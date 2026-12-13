import React, { useState } from 'react';
import { api, P } from '../api';
import { ResourceTable, usePerms } from '../resource';
import { Tabs, Badge, useApi, Loading, fmtM, fmtN, today, useRun, Empty, Modal, Status, Kpi } from '../ui';
import { ChartView } from '../Chart';
import { OPTIONS } from '../../../shared/resources';

export default function Finance({ project }: { project: any }) {
  const [tab, setTab] = useState('synthese');
  return <div><h1>Finances, attachements et changements</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['synthese', 'Synthèse'], ['attachements', 'Attachements'], ['situations', 'Situations'], ['paiements', 'Règlements'], ['changes', 'Avenants et modifications'], ['penalites', 'Pénalités'], ['revision', 'Révision des prix'], ['couts', 'Budget et coûts'], ['params', 'Paramètres financiers']]} />
    {tab === 'synthese' && <Overview project={project} />}
    {tab === 'attachements' && <Attachments />}
    {tab === 'situations' && <Situations project={project} />}
    {tab === 'paiements' && <ResourceTable resKey="payments" />}
    {tab === 'changes' && <Changes />}
    {tab === 'couts' && <><ResourceTable resKey="cost_budget" /><ResourceTable resKey="cost_actuals" /><ResourceTable resKey="cost_forecasts" /></>}
    {tab === 'params' && <Params />}
    {tab === 'penalites' && <Penalties project={project} />}
    {tab === 'revision' && <Revision />}
  </div>;
}

function Overview({ project }: { project: any }) {
  const [basis, setBasis] = useState('acceptee');
  const { data: o } = useApi<any>(P(`/finance/overview?date=${today()}&basis=${basis}`), [basis]);
  if (!o) return <Loading />;
  const c = o.contract, k = o.costs, e = o.evm, cash = o.cash;
  return <div>
    <div className="grid">
      <Kpi label="Marché initial (prix du marché)" value={fmtM(c.initial_total)} sub={`${c.prices_without_amount} prix sans montant`} />
      <Kpi label="Marché révisé (avec avenants approuvés)" value={fmtM(c.revised_total)} sub={`dont prix d'avenants / TS approuvés : ${fmtM(c.avenant_prices_total)}`} />
      <Kpi label="Travaux supplémentaires NON approuvés" value={fmtM(c.unapproved_supplementary_total)} sub="Non facturables, hors chiffre d'affaires" />
      <Kpi label="Demandes en attente (impact proposé)" value={fmtM(c.pending_changes.reduce((s: number, x: any) => s + x.cost, 0))} sub={c.pending_changes.map((x: any) => `${x.n} ${x.type.replace(/_/g, ' ')} (+${x.delay} j)`).join(', ') || 'aucune'} />
    </div>
    <div className="card"><h3>Budget de coût interne (distinct du chiffre d'affaires)</h3>
      <div className="tbl-wrap"><table><thead><tr><th>Nature</th><th className="num">Budget</th><th className="num">Coût réel</th><th className="num">Reste à dépenser</th><th className="num">Coût à terminaison</th></tr></thead>
        <tbody>{k.rows.map((r: any) => <tr key={r.category}><td>{OPTIONS.costCat[r.category as keyof typeof OPTIONS.costCat]}</td><td className="num">{fmtM(r.budget)}</td><td className="num">{fmtM(r.actual)}</td><td className="num">{fmtM(r.remaining_forecast)}</td><td className="num">{r.eac == null ? <span className="muted">n.c.</span> : fmtM(r.eac)}</td></tr>)}
          <tr className="group"><td>Total</td><td className="num">{fmtM(k.budget_total)}</td><td className="num">{fmtM(k.actual_total)}</td><td /><td className="num">{k.eac_total == null ? 'non calculable' : fmtM(k.eac_total)}</td></tr></tbody></table></div>
      <p className="small">Engagé matériaux (commandes validées) : {fmtM(k.committed_materials)} {k.committed_lines_without_price ? `(${k.committed_lines_without_price} ligne(s) sans prix d'achat)` : ''}. Marge à terminaison : <b>{k.margin_at_completion == null ? 'non calculable' : fmtM(k.margin_at_completion)}</b>.</p>
      <p className="small muted">{k.margin_note}</p></div>
    <div className="card"><div className="row" style={{ justifyContent: 'space-between' }}><h3>Valeur acquise (base : budget de coût)</h3><select value={basis} onChange={ev => setBasis(ev.target.value)}><option value="acceptee">Quantités acceptées</option><option value="declaree">Quantités déclarées</option></select></div>
      {!e.available ? <div className="alert warn">Non affichée : aucun prix ne dispose à la fois d'un budget de coût, d'un avancement et d'un prévu à date compatibles.</div> : <>
        <div className="grid"><Kpi label="PV (prévu)" value={fmtM(e.PV)} /><Kpi label="EV (acquis)" value={fmtM(e.EV)} /><Kpi label="AC (coût réel)" value={fmtM(e.AC)} /><Kpi label="SPI = EV/PV" value={fmtN(e.SPI, 2)} /><Kpi label="CPI = EV/AC" value={fmtN(e.CPI, 2)} /></div>
        <p className="small">Couverture : {e.coverage == null ? '—' : `${Math.round(e.coverage * 100)} %`} du budget. Exclus : {e.excluded.join(' ; ') || 'aucun'}. Coûts réels non imputés à un prix (exclus) : {fmtM(e.unassigned_actual_costs)}.</p></>}
      <ul className="small muted">{Object.entries(e.formulas).map(([k2, v]) => <li key={k2}>{k2} : {String(v)}</li>)}</ul><p className="small muted">{e.note}</p></div>
    <div className="grid wide">
      <ChartView title="Situations : montant brut de période" kind="bar" unit={project.currency} labels={cash.situations.map((s: any) => `n°${s.number} v${s.version} (${s.status})`)} series={[{ label: 'Brut période', data: cash.situations.map((s: any) => s.gross_period) }, { label: 'Réglé', data: cash.situations.map((s: any) => s.paid) }]} />
      <ChartView title="Trésorerie : règlements reçus et coûts par mois" kind="bar" unit={project.currency} labels={[...new Set([...cash.paid_by_month.map((x: any) => x.month), ...cash.costs_by_month.map((x: any) => x.month), ...cash.expected_payments.map((x: any) => x.month)])].sort() as string[]}
        series={(() => { const ms = [...new Set([...cash.paid_by_month.map((x: any) => x.month), ...cash.costs_by_month.map((x: any) => x.month), ...cash.expected_payments.map((x: any) => x.month)])].sort(); const f = (arr: any[]) => ms.map(m => arr.find(x => x.month === m)?.s ?? null); return [{ label: 'Reçu', data: f(cash.paid_by_month) }, { label: 'Prévu (saisi)', data: f(cash.expected_payments) }, { label: 'Coûts réels', data: f(cash.costs_by_month) }]; })()} note={cash.note} />
    </div>
  </div>;
}

function Attachments() {
  const run = useRun(); const perms = usePerms(); const [open, setOpen] = useState<any | null>(null);
  const flow: Record<string, [string, string][]> = { brouillon: [['presente', 'Présenter']], presente: [['contradictoire_valide', 'Valider (contradictoire)'], ['conteste', 'Contesté']], conteste: [['presente', 'Représenter'], ['brouillon', 'Brouillon']] };
  return <>
    <div className="alert info small">Un attachement reprend les quantités <b>acceptées</b>, non reprises et non encore attachées. Une quantité ne peut figurer que dans un seul attachement ; une fois l'attachement validé contradictoirement, ses quantités sont verrouillées.</div>
    <ResourceTable resKey="attachments" onRow={setOpen} actions={(a, reload) => <>
      {a.status === 'brouillon' && perms.write.attachments && <button className="small" onClick={async () => { if (await run(() => api.post(P(`/attachments/${a.id}/collect`)), 'Quantités reprises')) reload(); }}>Reprendre les quantités acceptées</button>}
      {(flow[a.status] ?? []).map(([s, l]) => <button key={s} className="small" onClick={async () => { const signatory = s === 'contradictoire_valide' ? prompt('Signataire contradictoire (MOA / MOE)') : undefined; if (s === 'contradictoire_valide' && !signatory) return; if (await run(() => api.post(P(`/attachments/${a.id}/status`), { status: s, signatory }), 'Statut mis à jour')) reload(); }}>{l}</button>)}
    </>} />
    {open && <AttachmentDetail a={open} onClose={() => setOpen(null)} />}
  </>;
}
function AttachmentDetail({ a, onClose }: { a: any; onClose: () => void }) {
  const { data } = useApi<any>(P(`/attachments/${a.id}/lines`));
  return <Modal title={`Attachement ${a.number} — ${a.status}`} onClose={onClose} wide>
    {!data ? <Loading /> : !data.lines.length ? <Empty>Attachement vide</Empty> : <div className="tbl-wrap"><table><thead><tr><th>Prix</th><th>Désignation</th><th>U</th><th className="num">Quantité</th><th className="num">PU</th><th className="num">Montant</th><th className="num">Saisies</th></tr></thead>
      <tbody>{data.lines.map((l: any) => <tr key={l.price_id}><td>{l.number}</td><td>{l.designation}</td><td>{l.unit}</td><td className="num">{fmtN(l.qty, 3)}</td><td className="num">{fmtM(l.unit_price)}</td><td className="num">{fmtM(l.amount)}</td><td className="num">{l.entries}</td></tr>)}</tbody></table></div>}
  </Modal>;
}

function Situations({ project }: { project: any }) {
  const run = useRun(); const perms = usePerms(); const [end, setEnd] = useState(today()); const [prev, setPrev] = useState<any | null>(null); const [k, setK] = useState(0); const [open, setOpen] = useState<number | null>(null);
  return <>
    <div className="card row">
      <label className="f">Arrêtée au<input type="date" value={end} onChange={e => setEnd(e.target.value)} /></label>
      <button onClick={async () => setPrev(await run(() => api.get(P(`/situations/preview?period_end=${end}`))))}>Prévisualiser</button>
      {perms.write.situations && <button className="primary" onClick={async () => { const r: any = await run(() => api.post(P('/situations/generate'), { period_end: end }), 'Situation générée (brouillon)'); if (r) { setK(k + 1); setOpen(r.id); } }}>Générer la situation</button>}
      <span className="small muted">Cumul issu des attachements validés ; précédent = dernière situation approuvée ; les situations approuvées sont figées (PU et quantités enregistrés).</span>
    </div>
    {prev && <SituationView s={{ ...prev, number: '(prévisualisation)', status: 'aperçu' }} currency={project.currency} />}
    <ResourceTable resKey="situations" reloadKey={k} onRow={r => setOpen(r.id)} actions={(s, reload) => <>
      {s.status === 'brouillon' && perms.write.situations && <button className="small" onClick={async () => { if (await run(() => api.post(P(`/situations/${s.id}/submit`)), 'Soumise')) reload(); }}>Soumettre</button>}
      {s.status === 'soumise' && perms.actions.approve_situation && <button className="small primary" onClick={async () => { if (confirm('Approuver ? La situation sera figée.') && await run(() => api.post(P(`/situations/${s.id}/approve`)), 'Situation approuvée')) reload(); }}>Approuver</button>}
      <a className="btn small" href={P(`/exports/situation/${s.id}/pdf`)}>PDF</a><a className="btn small" href={P(`/exports/situation/${s.id}/xlsx`)}>Excel</a>
    </>} />
    {open && <SituationModal id={open} currency={project.currency} onClose={() => setOpen(null)} />}
  </>;
}
function SituationModal({ id, currency, onClose }: { id: number; currency: string; onClose: () => void }) {
  const { data } = useApi<any>(P(`/situations/${id}`));
  return <Modal title={`Situation ${data ? `n°${data.number} v${data.version} — ${data.status}` : ''}`} onClose={onClose} wide>{!data ? <Loading /> : <SituationView s={{ ...data, ...data.params_snapshot, deductions: data.deductions }} currency={currency} />}</Modal>;
}
function SituationView({ s, currency }: { s: any; currency: string }) {
  return <div className="card">
    <h3>Situation {s.number} arrêtée au {s.period_end} <Status v={s.status} /></h3>
    {s.alerts?.map((a: string) => <div key={a} className="alert warn small">{a}</div>)}
    <div className="tbl-wrap" style={{ maxHeight: 340 }}><table><thead><tr><th>Prix</th><th>Désignation</th><th>U</th><th className="num">PU</th><th className="num">Cumul</th><th className="num">Précédent</th><th className="num">Période</th><th className="num">Montant cumulé</th><th className="num">Montant période</th></tr></thead>
      <tbody>{s.lines.map((l: any) => <tr key={l.price_id}><td>{l.price_number}</td><td className="small">{l.designation}</td><td>{l.unit}</td><td className="num">{fmtM(l.unit_price)}</td><td className="num">{l.cumulative_pct != null ? `${l.cumulative_pct} %` : fmtN(l.cumulative_qty, 3)}</td><td className="num">{fmtN(l.previous_qty, 3)}</td><td className="num">{fmtN(l.period_qty, 3)}</td><td className="num">{fmtM(l.amount_cumulative)}</td><td className="num">{fmtM(l.amount_period)}</td></tr>)}</tbody></table></div>
    <dl className="dl" style={{ marginTop: 10 }}>
      <dt>Brut cumulé</dt><dd>{fmtM(s.gross_cumulative)} {currency}</dd><dt>Brut précédent</dt><dd>{fmtM(s.gross_previous)}</dd><dt>Brut de la période</dt><dd><b>{fmtM(s.gross_period)}</b></dd>
      {s.revision?.items?.map((r: any) => <React.Fragment key={r.formula_id}><dt>+ Révision — {r.label}</dt><dd>{r.amount == null ? <Badge kind="warn">non calculée (index manquant)</Badge> : <>{fmtM(r.amount)} <span className="small muted">(base {fmtM(r.base)} × (K − 1), K = {r.k} au mois {r.month} ; {r.detail} ; source : {r.source ?? '—'})</span></>}</dd></React.Fragment>)}
      {s.revision?.total != null && <><dt>Montant révisé de la période</dt><dd><b>{fmtM(s.base_period)}</b></dd></>}
      {(s.deductions ?? []).map((d: any) => <React.Fragment key={d.key}><dt>− {d.label}</dt><dd>{fmtM(d.amount)} <span className="small muted">(base : {d.base} ; source : {d.source})</span></dd></React.Fragment>)}
      {s.tva && <><dt>+ {s.tva.label}</dt><dd>{fmtM(s.tva.amount)} <span className="small muted">({s.tva.source})</span></dd></>}
      <dt>Net de la période</dt><dd><b>{fmtM(s.net_period)}</b></dd>
    </dl>
    {s.not_calculated?.length > 0 && <div className="small"><b>Non calculé :</b><ul>{s.not_calculated.map((x: string) => <li key={x}>{x}</li>)}</ul></div>}
    {s.excluded?.length > 0 && <div className="small"><b>Exclus :</b><ul>{s.excluded.map((x: any) => <li key={x.number}>{x.number} — {x.reason}</li>)}</ul></div>}
    {s.order_note && <p className="small muted">{s.order_note}</p>}
  </div>;
}

function Changes() {
  const run = useRun(); const perms = usePerms(); const [imp, setImp] = useState<any | null>(null);
  return <>
    <div className="alert info small">Sont séparés : marché initial, avenants approuvés, demandes en attente et travaux supplémentaires non approuvés. Les variations de quantités ne s'appliquent qu'après approbation (référence de l'acte obligatoire).</div>
    <ResourceTable resKey="changes" actions={(c, reload) => <>
      <button className="small" onClick={async () => setImp(await run(() => api.get(P(`/changes/${c.id}/impact`))))}>Impact</button>
      {perms.actions.approve_change && c.status === 'brouillon' && <button className="small" onClick={async () => { if (await run(() => api.post(P(`/changes/${c.id}/submit`)), 'Soumise')) reload(); }}>Mettre en attente</button>}
      {perms.actions.approve_change && ['en_attente', 'brouillon'].includes(c.status) && <>
        <button className="small primary" onClick={async () => { const ref = prompt('Référence de l\'acte d\'approbation (avenant signé, OS…)'); if (!ref) return; const cost = prompt('Impact coût approuvé (vide si non chiffré)', c.proposed_cost_impact ?? ''); const delay = prompt('Impact délai approuvé en jours (vide si aucun)', c.proposed_delay_days ?? '');
          if (await run(() => api.post(P(`/changes/${c.id}/approve`), { approval_reference: ref, approved_cost_impact: cost ? Number(cost) : null, approved_delay_days: delay ? Number(delay) : null }), 'Approuvé')) reload(); }}>Approuver</button>
        <button className="small danger" onClick={async () => { if (await run(() => api.post(P(`/changes/${c.id}/refuse`)), 'Refusé')) reload(); }}>Refuser</button></>}
    </>} />
    <ResourceTable resKey="change_lines" title="Variations de quantités par prix" />
    {imp && <Modal title={`Impact — ${imp.change.reference}`} onClose={() => setImp(null)}>
      <p>Statut : <Status v={imp.change.status} labels={OPTIONS.changeStatus} /> — impact proposé : {fmtM(imp.change.proposed_cost_impact)} / {imp.change.proposed_delay_days ?? '—'} j.</p>
      <p>Valeur des variations de quantités (au PU) : {fmtM(imp.quantity_value_impact)} {imp.lines_without_price ? <Badge kind="warn">{imp.lines_without_price} ligne(s) sans PU</Badge> : null}</p>
      {imp.new_prices.length > 0 && <><h3>Prix nouveaux liés</h3><ul>{imp.new_prices.map((p: any) => <li key={p.number}>{p.number} — {p.designation} — PU {p.unit_price == null ? <Badge kind="warn">non fixé</Badge> : fmtM(p.unit_price)}</li>)}</ul></>}
      {imp.schedule && <p className="small">{imp.schedule.note}</p>}
    </Modal>}
  </>;
}

function Params() {
  const run = useRun(); const perms = usePerms();
  return <>
    <div className="alert warn small">Aucun paramètre (TVA, retenue de garantie, avance, pénalités, délais de paiement) n'est actif sans validation, avec la clause ou la référence de la pièce du marché. Modifier une valeur la remet « à valider ».</div>
    <ResourceTable resKey="finance_params" actions={(f, reload) => f.status !== 'valide' && perms.actions.validate_params ? <button className="small" onClick={async () => { if (await run(() => api.post(P(`/finance_params/${f.id}/validate`)), 'Paramètre validé')) reload(); }}>Valider</button> : null} />
  </>;
}

function Penalties({ project }: { project: any }) {
  const run = useRun(); const perms = usePerms(); const can = perms.actions.decide_penalty;
  return <>
    <div className="alert warn small">Le logiciel ne décide d'aucune pénalité. Un constat de retard est enregistré ici ; un calcul peut être proposé avec les paramètres validés (pénalité par jour ou ‰ du marché, plafond). Seule une pénalité <b>décidée</b>, avec la référence et la date de la décision du maître d'ouvrage, est déduite, et une seule fois : dans la première situation approuvée arrêtée après sa date.</div>
    <ResourceTable resKey="penalties" actions={(p, reload) => can && p.status === 'constatee' ? <>
      <button className="small" onClick={async () => { if (await run(() => api.post(P(`/penalties/${p.id}/compute`)), 'Calcul proposé')) reload(); }}>Calculer</button>
      <button className="small primary" onClick={async () => {
        const amount = prompt(`Montant arrêté par la décision (${project.currency})`, p.computed_amount ?? ''); if (!amount) return;
        const ref = prompt('Référence de la décision (courrier, OS, décompte notifié…)'); if (!ref) return;
        const date = prompt('Date de la décision (AAAA-MM-JJ)', today()); if (!date) return;
        if (await run(() => api.post(P(`/penalties/${p.id}/decide`), { amount: Number(amount.replace(',', '.')), decision_reference: ref, decision_date: date }), 'Décision enregistrée')) reload(); }}>Enregistrer la décision</button>
      <button className="small danger" onClick={async () => { const reason = prompt('Motif de l\'annulation'); if (reason && await run(() => api.post(P(`/penalties/${p.id}/cancel`), { reason }), 'Annulée')) reload(); }}>Annuler</button>
    </> : can && p.status === 'decidee' && !p.situation_id ? <button className="small danger" onClick={async () => { const reason = prompt('Motif de l\'annulation de la décision'); if (reason && await run(() => api.post(P(`/penalties/${p.id}/cancel`), { reason }), 'Annulée')) reload(); }}>Annuler</button> : null} />
  </>;
}

function Revision() {
  const run = useRun(); const perms = usePerms(); const [k, setK] = useState<any | null>(null);
  return <>
    <div className="alert info small">Coefficient K = a + Σ bᵢ × Iᵢ(m) / Iᵢ(m₀), formule et valeurs d'index <b>saisies d'après les pièces du marché et les publications officielles</b> (aucune valeur fournie par le logiciel). Une formule ne s'applique qu'une fois validée, avec sa source ; une formule par lot, ou une formule générale. Si un index manque, la révision n'est pas calculée (jamais supposée). La révision s'ajoute au montant de la période avant retenues et TVA : ordre à confirmer selon le CPS.</div>
    <ResourceTable resKey="revision_formulas" actions={(f, reload) => <>
      <button className="small" onClick={async () => { const month = prompt('Mois à tester (AAAA-MM)', today().slice(0, 7)); if (month) setK(await run(() => api.get(P(`/revision_formulas/${f.id}/k?month=${month}`)))); }}>Tester K</button>
      {f.status !== 'valide' && perms.actions.validate_params && <button className="small primary" onClick={async () => { if (await run(() => api.post(P(`/revision_formulas/${f.id}/validate`)), 'Formule validée')) reload(); }}>Valider</button>}
    </>} />
    {k && <div className={`alert ${k.k == null ? 'warn' : 'info'}`}>{k.formula} — {k.month} : {k.k == null ? `non calculable, index manquant(s) : ${k.missing.join(', ')}` : k.detail}{k.status !== 'valide' ? ' (formule non validée : non appliquée aux situations)' : ''}</div>}
    <ResourceTable resKey="revision_indices" />
  </>;
}
