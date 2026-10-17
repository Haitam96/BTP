import React, { useState } from 'react';
import { api, P, R } from '../api';
import { ResourceTable, usePerms, Uploader, FileList, useOptions } from '../resource';
import { Status, useRun, useApi, Loading, Badge, fmtN, today } from '../ui';
import { OPTIONS } from '../../../shared/resources';

export default function Journal() {
  const qd = /date=(\d{4}-\d{2}-\d{2})/.exec(window.location.hash)?.[1];
  const [date, setDate] = useState(qd ?? today());
  const [k, setK] = useState(0);
  const { data: r, loading } = useApi<any>(P(`/reports/by-date/${date}`), [date, k]);
  const run = useRun(); const perms = usePerms();
  const reload = () => setK(k + 1);
  const shift = (n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); setDate(d.toISOString().slice(0, 10)); };
  return <div>
    <div className="row"><h1 style={{ flex: 1, margin: 0 }}>Journal de chantier</h1>
      <button onClick={() => shift(-1)} aria-label="Jour précédent">◀</button><input type="date" value={date} onChange={e => setDate(e.target.value)} aria-label="Date" /><button onClick={() => shift(1)} aria-label="Jour suivant">▶</button>
      <a className="btn" href={P(`/exports/report-daily.pdf?date=${date}`)}>Rapport PDF</a></div>
    {loading && !r ? <Loading /> : !r ? <div className="card"><p>Aucun journal pour le {date}.</p>
      {perms.write.daily_reports && <button className="primary" onClick={async () => { if (await run(() => api.post(R('daily_reports'), { date }), 'Journal créé')) reload(); }}>Créer le journal du {date}</button>}</div> : <Report r={r} reload={reload} />}
  </div>;
}

function Report({ r, reload }: { r: any; reload: () => void }) {
  const run = useRun(); const perms = usePerms();
  const locked = r.status === 'valide';
  const status = async (s: string) => { const reason = s === 'brouillon' ? prompt('Motif de la réouverture (journalisé)') : undefined; if (s === 'brouillon' && !reason) return; if (await run(() => api.post(P(`/reports/${r.id}/status`), { status: s, reason }), 'Statut mis à jour')) reload(); };
  const totals = r.attendance.reduce((a: any, x: any) => ({ head: a.head + (x.present ? x.headcount : 0), h: a.h + (x.hours_normal + x.hours_overtime) * x.headcount, hu: a.hu + x.unproductive_hours * x.headcount, unalloc: a.unalloc + (x.present ? Math.max(0, (x.hours_normal + x.hours_overtime - x.unproductive_hours) * x.headcount - x.allocated) : 0) }), { head: 0, h: 0, hu: 0, unalloc: 0 });
  return <div>
    <div className="card row" style={{ justifyContent: 'space-between' }}>
      <div><Status v={r.status} labels={OPTIONS.reportStatus} /> <span className="small muted">{r.validated_at ? `validé le ${r.validated_at}` : ''}</span></div>
      <div className="row">
        {r.status === 'brouillon' && perms.write.daily_reports && <button onClick={() => status('soumis')}>Soumettre</button>}
        {r.status !== 'valide' && perms.actions.validate_report && <button className="primary" onClick={() => status('valide')}>Valider</button>}
        {r.status === 'valide' && perms.actions.validate_report && <button onClick={() => status('brouillon')}>Rouvrir (motivé)</button>}
      </div>
    </div>
    {locked && <div className="alert info">Journal validé : les saisies sont verrouillées. Les photos et heures ne valent pas réception des travaux.</div>}
    <div className="grid">
      <div className="card kpi"><div className="l">Effectif présent</div><div className="v">{totals.head}</div><div className="s">{fmtN(totals.h, 1)} h pointées, {fmtN(totals.hu, 1)} h improductives</div></div>
      <div className="card kpi"><div className="l">Heures productives non affectées</div><div className="v">{fmtN(totals.unalloc, 1)} h</div><div className="s">{totals.unalloc > 0 ? 'Affectez-les aux tâches / prix (ci-dessous)' : 'Toutes affectées'}</div></div>
    </div>
    <ResourceTable resKey="daily_reports" filter={{ id: r.id }} title="Météo et observations" noAdd columns={['weather', 'temperature', 'weather_effect', 'notes']} />
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}><h3>Effectifs et heures</h3>{!locked && perms.write.attendance && <TeamAdd reportId={r.id} onDone={reload} />}</div>
      <p className="small muted">Chaque ouvrier n'est pointé qu'une fois par jour ; s'il intervient sur plusieurs tâches, répartissez ses heures (allocation). Ligne anonyme (sans ouvrier) : effectif global d'un sous-traitant, heures par personne.</p>
      <ResourceTable resKey="attendance" filter={{ report_id: r.id }} compact reloadKey={r} columns={['worker_id', 'team_id', 'company_id', 'trade', 'headcount', 'present', 'absence_reason', 'hours_normal', 'hours_overtime', 'unproductive_hours', 'unproductive_reason']} />
      {!locked && <Allocate reportId={r.id} onDone={reload} />}
    </div>
    <div className="card">
      <h3>Quantités du jour</h3>
      <p className="small muted">Saisie unique par prix et zone. Statuts : déclarée → contrôlée → acceptée / refusée ; « reprise » = non rémunérable. L'attachement et la facturation se font dans Finances.</p>
      <ResourceTable resKey="quantity_entries" filter={{ report_id: r.id }} defaults={{ date: r.date }} compact reloadKey={r} columns={['price_id', 'task_id', 'location_id', 'quantity', 'unit', 'is_rework', 'status', 'notes']} />
    </div>
    <ResourceTable resKey="report_equipment" filter={{ report_id: r.id }} title="Matériels" />
    <ResourceTable resKey="report_events" filter={{ report_id: r.id }} title="Incidents, blocages, contrôles, livraisons, visites" />
    {r.deliveries.length > 0 && <div className="card"><h3>Livraisons enregistrées ce jour</h3><ul>{r.deliveries.map((d: any) => <li key={d.id}>{d.material} : {fmtN(d.qty_delivered)} livrés, {d.qty_conform == null ? <Badge kind="warn">contrôle à faire</Badge> : `${fmtN(d.qty_conform)} conformes`}</li>)}</ul></div>}
    <div className="card"><div className="row" style={{ justifyContent: 'space-between' }}><h3>Photos et pièces jointes</h3>{perms.write.daily_reports && <Uploader entityType="daily_reports" entityId={r.id} label="Ajouter une photo / pièce" accept=".jpg,.jpeg,.png,.webp,.pdf" onDone={reload} />}</div>
      <FileList entityType="daily_reports" entityId={r.id} reloadKey={r} /></div>
    <div className="card"><h3>Historique des modifications</h3><ul className="small">{r.history.map((h: any, i: number) => <li key={i}>{h.at} — {h.name ?? '?'} — {h.action}{h.reason ? ` (${h.reason})` : ''}</li>)}</ul></div>
  </div>;
}

function TeamAdd({ reportId, onDone }: { reportId: number; onDone: () => void }) {
  const teams = useOptions('teams'); const [t, setT] = useState(''); const [h, setH] = useState('8'); const [o, setO] = useState('0'); const run = useRun();
  return <div className="row"><select value={t} onChange={e => setT(e.target.value)} aria-label="Équipe"><option value="">Pointer une équipe…</option>{teams.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
    <input style={{ width: 60 }} value={h} onChange={e => setH(e.target.value)} aria-label="Heures normales" title="Heures normales" /><input style={{ width: 50 }} value={o} onChange={e => setO(e.target.value)} aria-label="Heures sup" title="Heures sup." />
    <button disabled={!t} onClick={async () => { const r: any = await run(() => api.post(P(`/reports/${reportId}/team`), { team_id: Number(t), hours_normal: Number(h), hours_overtime: Number(o) })); if (r) { alert(`${r.added} ouvrier(s) pointé(s)${r.note ? '. ' + r.note : ''}`); onDone(); } }}>Pointer</button></div>;
}

function Allocate({ reportId, onDone }: { reportId: number; onDone: () => void }) {
  const teams = useOptions('teams'); const tasks = useOptions('tasks'); const prices = useOptions('prices');
  const [team, setTeam] = useState(''); const [splits, setSplits] = useState<any[]>([{ pct: 100 }]); const run = useRun();
  const tot = splits.reduce((s, x) => s + Number(x.pct || 0), 0);
  return <details style={{ marginTop: 8 }}><summary>Répartir les heures productives d'une équipe entre tâches / prix</summary>
    <div className="row" style={{ margin: '6px 0' }}><select value={team} onChange={e => setTeam(e.target.value)}><option value="">Toutes les lignes présentes</option>{teams.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select></div>
    {splits.map((s, i) => <div className="row" key={i} style={{ marginBottom: 4 }}>
      <select value={s.task_id ?? ''} onChange={e => { const n = [...splits]; n[i] = { ...s, task_id: e.target.value ? Number(e.target.value) : undefined }; setSplits(n); }}><option value="">Tâche…</option>{tasks.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <select value={s.price_id ?? ''} onChange={e => { const n = [...splits]; n[i] = { ...s, price_id: e.target.value ? Number(e.target.value) : undefined }; setSplits(n); }}><option value="">Prix…</option>{prices.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <input style={{ width: 70 }} value={s.pct} onChange={e => { const n = [...splits]; n[i] = { ...s, pct: e.target.value }; setSplits(n); }} aria-label="Pourcentage" /> %
      <button className="small" onClick={() => setSplits(splits.filter((_, j) => j !== i))}>✕</button></div>)}
    <div className="row"><button className="small" onClick={() => setSplits([...splits, { pct: 0 }])}>+ ligne</button><span className={tot === 100 ? '' : 'badge warn'}>Total {tot} %</span>
      <button className="primary small" disabled={tot !== 100} onClick={async () => { if (await run(() => api.post(P(`/reports/${reportId}/allocate`), { team_id: team ? Number(team) : undefined, splits }), 'Heures réparties (remplace les allocations des lignes concernées)')) onDone(); }}>Appliquer</button></div>
  </details>;
}
