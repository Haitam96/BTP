import React, { useState } from 'react';
import { api, P } from '../api';
import { ResourceTable, usePerms, Uploader, FileList } from '../resource';
import { Tabs, Modal, Status, useRun, Badge, useApi, Loading, Empty, today } from '../ui';
import { OPTIONS } from '../../../shared/resources';

const D = (s?: string | null) => s ?? <span className="muted">non calculable</span>;

export default function Preparation() {
  const [tab, setTab] = useState('couples');
  const [day, setDay] = useState(today());
  const { data, error, reload } = useApi<any>(P(`/preparation?today=${day}`), [day]);
  const [sel, setSel] = useState<any | null>(null);
  const [task, setTask] = useState<any | null>(null);
  return <div>
    <div className="row"><h1 style={{ flex: 1, margin: 0 }}>Préparation et autorisation de démarrage</h1><label className="f">Date de situation<input type="date" value={day} onChange={e => setDay(e.target.value)} /></label></div>
    <p className="small muted">Échéances calculées à rebours depuis le planning : étapes séquentielles cumulées, branches parallèles (études / achats) selon la plus contraignante. « Au plus tard » = depuis le début au plus tard du CPM ; « cible » = depuis le début prévu. Délais en {data?.basis === 'calendaires' ? 'jours calendaires' : 'jours ouvrés'}. L'application enregistre les visas, elle ne les remplace pas.</p>
    <Tabs value={tab} onChange={setTab} tabs={[['couples', 'Par prix et zone'], ['prerequis', 'Prérequis et soumissions'], ['saisie', 'Saisie des prérequis'], ['liens', 'Enchaînements']]} />
    {!data ? <Loading error={error} /> : data.error ? <div className="alert bad">{data.error}</div> : <>
      {data.schedule_errors?.map((e: any, i: number) => <div key={i} className="alert warn">{e.message}</div>)}
      {tab === 'couples' && <Couples rows={data.couples} onTask={id => setTask({ id })} />}
      {tab === 'prerequis' && <PrereqTable rows={data.prereqs} onOpen={setSel} />}
    </>}
    {tab === 'saisie' && <ResourceTable resKey="prerequisites" reloadKey={data} />}
    {tab === 'liens' && <><p className="small muted">« Le prérequis A ne peut démarrer qu'après l'aboutissement de B » (ex. échantillon après acceptation de la fiche technique).</p><ResourceTable resKey="prerequisite_links" /></>}
    {sel && <PrereqDrawer p={sel} onClose={() => { setSel(null); reload(); }} />}
    {task && <TaskDrawer task={task} onClose={() => { setTask(null); reload(); }} />}
  </div>;
}

function Couples({ rows, onTask }: { rows: any[]; onTask: (id: number) => void }) {
  if (!rows.length) return <Empty>Aucun lien tâche ↔ prix : reliez les tâches aux prix (Structure → Liens).</Empty>;
  return <div className="tbl-wrap"><table><thead><tr><th>Prix</th><th>Zone</th><th>Début cible</th><th>Début au plus tard</th><th>1re date possible</th><th>Lancer études</th><th>Soumettre</th><th>Approbation attendue</th><th>Commander</th><th>Livraison</th><th>Préalables et contrôles</th><th>Prérequis ouverts / blocages</th><th>Responsable / prochaine action</th></tr></thead>
    <tbody>{rows.map(c => {
      const late = c.prerequisites_open.some((p: any) => p.overdue?.length);
      return <tr key={`${c.price_id}-${c.location_id}`}>
        <td style={{ minWidth: 170 }}><b>{c.price_number}</b><div className="small muted">{c.designation?.slice(0, 50)}</div>{c.task_ids.map((t: number) => <button key={t} className="small" onClick={() => onTask(t)}>tâche #{t}</button>)}</td>
        <td>{c.location}{c.started ? <div><Badge kind="good">démarré</Badge></div> : null}</td><td className="nw">{D(c.target_start)}</td><td className="nw">{D(c.latest_start)}</td><td>{c.calculable ? D(c.earliest_possible) : <span title={c.missing.join(' ; ')}><Badge kind="warn">date non calculable</Badge></span>}</td>
        <td className="nw">{c.study_start ?? '—'}</td><td className="nw">{c.submission ?? '—'}</td><td className="nw">{c.approval ?? '—'}</td><td className="nw">{c.order ?? '—'}</td><td className="nw">{c.delivery ?? '—'}</td>
        <td className="small">{c.controls.join(' ; ') || '—'}</td>
        <td className="small">{c.prerequisites_open.map((p: any) => <div key={p.id}><Status v={p.status} labels={OPTIONS.prereqStatus} /> {p.title} — {p.why}{p.overdue?.length ? <Badge kind="bad">{p.overdue.join(', ')}</Badge> : null}</div>)}
          {c.blockers.map((b: string) => <div key={b}><Badge kind="bad">blocage</Badge> {b}</div>)}{!c.prerequisites_open.length && !c.blockers.length && <Badge kind="good">aucun</Badge>}{late && ' '}
          {c.missing.length > 0 && <div className="muted">Manque : {c.missing.join(' ; ')}</div>}</td>
        <td className="small">{c.responsibles.join(', ') || '—'}<div>{c.next_actions.join(' ; ')}</div></td>
      </tr>;
    })}</tbody></table></div>;
}

function PrereqTable({ rows, onOpen }: { rows: any[]; onOpen: (p: any) => void }) {
  if (!rows.length) return <Empty>Aucun prérequis. Ajoutez-en dans l'onglet « Saisie ».</Empty>;
  return <div className="tbl-wrap"><table><thead><tr><th>Prérequis</th><th>Type</th><th>Tâche</th><th>Statut</th><th>Rév.</th><th>Études au plus tard</th><th>Soumission au plus tard</th><th>Approbation au plus tard</th><th>Commande au plus tard</th><th>Au plus tôt (disponible)</th><th>Alertes</th></tr></thead>
    <tbody>{rows.map(p => <tr key={p.id} onClick={() => onOpen(p)} style={{ cursor: 'pointer' }}>
      <td>{p.title}</td><td>{OPTIONS.prereqType[p.type as keyof typeof OPTIONS.prereqType]}</td><td>{p.task_name}</td><td><Status v={p.status} labels={OPTIONS.prereqStatus} /></td><td>{p.revision}</td>
      <td>{p.plan?.latest.study_start ?? '—'}</td><td>{p.plan?.latest.submission ?? '—'}</td><td>{p.plan?.latest.approval ?? '—'}</td><td>{p.plan?.latest.order ?? '—'}</td><td>{p.plan?.earliest.available ?? p.plan?.earliest.approval ?? '—'}</td>
      <td className="small">{!p.plan?.calculable && <Badge kind="warn">non calculable : {p.plan?.missing.join(', ')}</Badge>}{p.plan?.overdue.map((o: string) => <Badge key={o} kind="bad">{o}</Badge>)}{p.plan?.notes.map((n: string) => <div key={n} className="muted">{n}</div>)}</td>
    </tr>)}</tbody></table></div>;
}

function PrereqDrawer({ p, onClose }: { p: any; onClose: () => void }) {
  const { data: h, reload } = useApi<any>(P(`/prerequisites/${p.id}/history`));
  const [cur, setCur] = useState(p);
  const run = useRun(); const perms = usePerms();
  const [form, setForm] = useState<string | null>(null);
  const [v, setV] = useState<any>({ date: today() });
  const refresh = async () => { reload(); const r = await api.get(P(`/r/prerequisites/${p.id}`)); setCur(r); };
  const act = async (url: string, body: any, msg: string) => { if (await run(() => api.post(P(url), body), msg)) { setForm(null); setV({ date: today() }); refresh(); } };
  return <div className="drawer">
    <div className="row" style={{ justifyContent: 'space-between' }}><h2>{cur.title}</h2><button onClick={onClose}>✕</button></div>
    <div className="row"><Status v={cur.status} labels={OPTIONS.prereqStatus} /> <span>révision {cur.revision}</span> {cur.needs_submission ? <Badge>circuit de soumission</Badge> : <Badge>confirmation avec justificatif</Badge>}</div>
    <dl className="dl" style={{ marginTop: 8 }}>
      <dt>Responsable</dt><dd>{cur.responsible ?? '—'}</dd><dt>Destinataire</dt><dd>{cur.recipient ?? '—'}</dd><dt>Plan / indice</dt><dd>{cur.plan_index ?? '—'}</dd>
      <dt>Soumis le</dt><dd>{cur.actual_submission ?? '—'}</dd><dt>Réponse attendue</dt><dd>{cur.due_response ?? '—'}</dd><dt>Réponse le</dt><dd>{cur.actual_response ?? '—'}</dd>
      <dt>Justificatif</dt><dd>{cur.proof_reference ?? '—'}</dd><dt>Source des délais</dt><dd>{cur.duration_source ?? <Badge kind="warn">non renseignée</Badge>}</dd>
    </dl>
    <div className="row" style={{ margin: '10px 0' }}>
      {cur.needs_submission && ['brouillon', 'refuse', 'a_resoumettre'].includes(cur.status) && <button className="primary" onClick={() => setForm('submit')}>{cur.status === 'brouillon' ? 'Soumettre' : 'Resoumettre'}</button>}
      {cur.needs_submission && ['soumis', 'en_examen'].includes(cur.status) && perms.actions.review_submission && <button onClick={() => setForm('review')}>Enregistrer l'avis</button>}
      {!cur.needs_submission && cur.status !== 'accepte' && <button className="primary" onClick={() => setForm('confirm')}>Confirmer (justificatif)</button>}
      <Uploader entityType="prerequisites" entityId={cur.id} onDone={refresh} />
    </div>
    <FileList entityType="prerequisites" entityId={cur.id} reloadKey={h} />
    {form === 'submit' && <div className="card"><div className="form">
      <label className="f">Date<input type="date" value={v.date} onChange={e => setV({ ...v, date: e.target.value })} /></label>
      <label className="f">Destinataire<input value={v.recipient ?? cur.recipient ?? ''} onChange={e => setV({ ...v, recipient: e.target.value })} /></label>
      <label className="f full">Commentaire<textarea value={v.comments ?? ''} onChange={e => setV({ ...v, comments: e.target.value })} /></label></div>
      <button className="primary" onClick={() => act(`/prerequisites/${cur.id}/submit`, v, 'Soumission enregistrée')}>Enregistrer la soumission</button></div>}
    {form === 'review' && <div className="card"><div className="form">
      <label className="f">Avis<select value={v.action ?? ''} onChange={e => setV({ ...v, action: e.target.value })}><option value="">—</option><option value="mise_en_examen">En cours d'examen</option><option value="acceptation">Accepté</option><option value="acceptation_avec_observations">Accepté avec observations</option><option value="refus">Refusé</option><option value="demande_resoumission">À resoumettre</option></select></label>
      <label className="f">Date<input type="date" value={v.date} onChange={e => setV({ ...v, date: e.target.value })} /></label>
      <label className="f">Intervenant ayant rendu l'avis *<input value={v.reviewer_name ?? ''} onChange={e => setV({ ...v, reviewer_name: e.target.value })} /></label>
      <label className="f">Référence du visa / justificatif<input value={v.proof_reference ?? ''} onChange={e => setV({ ...v, proof_reference: e.target.value })} /></label>
      <label className="f full">Commentaires / motif<textarea value={v.comments ?? ''} onChange={e => setV({ ...v, comments: e.target.value })} /></label>
      {v.action === 'acceptation_avec_observations' && <label className="f full">Observations à lever (une par ligne) — le travail ne sera pas « prêt » tant qu'elles restent ouvertes<textarea value={v.cond ?? ''} onChange={e => setV({ ...v, cond: e.target.value })} /></label>}
    </div><button className="primary" onClick={() => act(`/prerequisites/${cur.id}/review`, { ...v, conditions: (v.cond ?? '').split('\n') }, 'Avis enregistré')}>Enregistrer</button></div>}
    {form === 'confirm' && <div className="card"><div className="form">
      <label className="f">Date<input type="date" value={v.date} onChange={e => setV({ ...v, date: e.target.value })} /></label>
      <label className="f">Référence du justificatif * (BL, PV, constat…)<input value={v.proof_reference ?? ''} onChange={e => setV({ ...v, proof_reference: e.target.value })} /></label>
      {cur.procurement ? <label className="f">Date de livraison<input type="date" value={v.delivery_date ?? ''} onChange={e => setV({ ...v, delivery_date: e.target.value })} /></label> : null}
    </div><button className="primary" onClick={() => act(`/prerequisites/${cur.id}/confirm`, v, 'Prérequis confirmé')}>Confirmer</button></div>}
    <h3>Observations à lever</h3>
    {!h?.conditions?.length ? <Empty>Aucune</Empty> : <ul>{h.conditions.map((c: any) => <li key={c.id}>{c.text} — <Status v={c.status} /> {c.proof_reference && <span className="small">({c.proof_reference})</span>}
      {c.status === 'ouverte' && perms.actions.review_submission && <button className="small" onClick={() => { const r = prompt('Justificatif de levée'); if (r) act(`/prerequisite_conditions/${c.id}/lift`, { proof_reference: r }, 'Observation levée'); }}>Lever</button>}</li>)}</ul>}
    <h3>Circuit de soumission</h3>
    {!h?.submissions?.length ? <Empty>Aucune étape</Empty> : <div className="tbl-wrap"><table><thead><tr><th>Date</th><th>Rév.</th><th>Étape</th><th>Intervenant</th><th>Commentaire</th><th>Saisi par</th></tr></thead>
      <tbody>{h.submissions.map((s: any) => <tr key={s.id}><td>{s.date}</td><td>{s.revision}</td><td>{s.action.replace(/_/g, ' ')}</td><td>{s.reviewer_name ?? s.recipient ?? '—'}</td><td className="small">{s.comments}</td><td>{s.user_name}</td></tr>)}</tbody></table></div>}
  </div>;
}

export function TaskDrawer({ task, onClose }: { task: { id: number }; onClose: () => void }) {
  const { data: t, reload: rt } = useApi<any>(P(`/r/tasks/${task.id}`));
  const { data: rd, reload } = useApi<any>(P(`/tasks/${task.id}/readiness`));
  const [tab, setTab] = useState('pret');
  const [der, setDer] = useState(false); const [reason, setReason] = useState('');
  const run = useRun(); const perms = usePerms();
  if (!t) return null;
  const refresh = () => { reload(); rt(); };
  return <div className="drawer">
    <div className="row" style={{ justifyContent: 'space-between' }}><h2>{t.name}</h2><button onClick={onClose}>✕</button></div>
    <div className="row"><Status v={t.status} labels={OPTIONS.taskStatus} /> <Badge>{OPTIONS.taskKind[t.kind as keyof typeof OPTIONS.taskKind]}</Badge> {!t.valued && <Badge kind="info">non valorisable</Badge>}</div>
    <dl className="dl" style={{ marginTop: 8 }}><dt>Prévu (courant)</dt><dd>{t.planned_start ?? '—'} → {t.planned_finish ?? '—'} ({t.duration_days ?? '?'} j)</dd><dt>Réel</dt><dd>{t.actual_start ?? '—'} → {t.actual_finish ?? '—'}</dd><dt>Responsable</dt><dd>{t.responsible ?? '—'}</dd><dt>Justification durée</dt><dd>{t.duration_source ?? <Badge kind="warn">à justifier</Badge>}</dd></dl>
    <Tabs value={tab} onChange={setTab} tabs={[['pret', 'Prêt à démarrer ?'], ['prix', 'Prix liés'], ['prerequis', 'Prérequis'], ['deps', 'Dépendances'], ['ctrl', 'Contrôles']]} />
    {tab === 'pret' && rd && <div>
      {rd.ready ? <div className="alert good">Tous les prérequis applicables sont satisfaits, avec justificatifs.</div> : <div className="alert warn">Non prête :<ul>{rd.missing.map((m: any, i: number) => <li key={i}>{m.label}</li>)}</ul></div>}
      {rd.authorization ? <div className="alert info">Démarrage autorisé le {rd.authorization.authorized_at}{rd.authorization.derogation ? ` PAR DÉROGATION — motif : ${rd.authorization.reason}` : ''}</div> : perms.actions.authorize_start && <>
        {rd.ready ? <button className="primary" onClick={async () => { if (await run(() => api.post(P(`/tasks/${t.id}/authorize`), {}), 'Démarrage autorisé')) refresh(); }}>Autoriser le démarrage</button>
          : perms.actions.derogation && <button className="danger" onClick={() => setDer(true)}>Autoriser par dérogation…</button>}
        {der && <div className="card"><label className="f">Motif détaillé de la dérogation (journalisé, 15 caractères min.)<textarea value={reason} onChange={e => setReason(e.target.value)} /></label>
          <button className="danger" onClick={async () => { if (await run(() => api.post(P(`/tasks/${t.id}/authorize`), { derogation: true, reason }), 'Dérogation enregistrée')) { setDer(false); refresh(); } }}>Confirmer la dérogation</button></div>}
      </>}
      <div className="row" style={{ marginTop: 10 }}>
        {!t.actual_start && <button onClick={async () => { const d = prompt('Date de début réel (AAAA-MM-JJ)', today()); if (d && await run(() => api.post(P(`/tasks/${t.id}/progress`), { action: 'start', date: d }), 'Début enregistré')) refresh(); }}>Déclarer le début réel</button>}
        {t.actual_start && !t.actual_finish && <button onClick={async () => { const d = prompt('Date de fin réelle (AAAA-MM-JJ)', today()); if (d && await run(() => api.post(P(`/tasks/${t.id}/progress`), { action: 'finish', date: d }), 'Fin enregistrée')) refresh(); }}>Déclarer la fin réelle</button>}
      </div>
    </div>}
    {tab === 'prix' && <ResourceTable resKey="task_prices" filter={{ task_id: t.id }} compact title="Prix liés (allocations)" />}
    {tab === 'prerequis' && <ResourceTable resKey="prerequisites" filter={{ task_id: t.id }} compact />}
    {tab === 'deps' && <><ResourceTable resKey="dependencies" filter={{ succ_id: t.id }} compact title="Prédécesseurs" /><ResourceTable resKey="dependencies" filter={{ pred_id: t.id }} compact title="Successeurs" /></>}
    {tab === 'ctrl' && <ResourceTable resKey="control_points" filter={{ blocks_task_id: t.id }} compact title="Points d'arrêt bloquant cette tâche" />}
  </div>;
}
