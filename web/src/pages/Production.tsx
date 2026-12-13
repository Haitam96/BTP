import React, { useMemo, useState } from 'react';
import { api, P } from '../api';
import { usePerms, ResourceTable, useOptions, SavedFilters } from '../resource';
import { Tabs, Badge, useApi, Loading, fmtN, fmtM, fmtPct, today, useRun, usePersisted, Empty } from '../ui';
import { ChartView } from '../Chart';

type Col = { k: string; l: string; f?: (r: any) => React.ReactNode; num?: boolean };
const N = (k: string) => (r: any) => fmtN(r[k], 3);
const COLS: Record<string, Col> = Object.fromEntries(([
  { k: 'lot', l: 'Lot' }, { k: 'number', l: 'N°' }, { k: 'designation', l: 'Désignation', f: r => <span title={r.designation}>{r.designation.slice(0, 60)}</span> }, { k: 'unit', l: 'U' },
  { k: 'initial_qty', l: 'Qté initiale', f: N('initial_qty'), num: true }, { k: 'approved_variation', l: 'Variation approuvée', f: N('approved_variation'), num: true }, { k: 'revised_qty', l: 'Qté révisée', f: N('revised_qty'), num: true },
  { k: 'planned_to_date', l: 'Prévue à date', f: N('planned_to_date'), num: true }, { k: 'day_qty', l: 'Réalisée du jour', f: N('day_qty'), num: true }, { k: 'declared_qty', l: 'Réalisée cumulée', f: N('declared_qty'), num: true },
  { k: 'controlled_qty', l: 'Contrôlée', f: N('controlled_qty'), num: true }, { k: 'accepted_qty', l: 'Acceptée', f: N('accepted_qty'), num: true }, { k: 'refused_qty', l: 'Refusée', f: N('refused_qty'), num: true }, { k: 'rework_qty', l: 'Reprises', f: N('rework_qty'), num: true },
  { k: 'remaining_qty', l: 'Reste', f: r => r.remaining_qty != null && r.remaining_qty < 0 ? <Badge kind="bad">{fmtN(r.remaining_qty)}</Badge> : fmtN(r.remaining_qty), num: true },
  { k: 'progress', l: 'Avancement', f: r => r.progress == null ? <span className="muted" title={r.progress_note}>n.c.</span> : fmtPct(r.progress), num: true },
  { k: 'unit_price', l: 'PU', f: r => r.unit_price == null ? <Badge kind="warn">absent</Badge> : fmtM(r.unit_price), num: true }, { k: 'value_realized', l: 'Valeur réalisée', f: r => fmtM(r.value_realized), num: true },
  { k: 'attached_amount', l: 'Montant attaché', f: r => fmtM(r.attached_amount), num: true }, { k: 'invoiced_amount', l: 'Montant facturé', f: r => fmtM(r.invoiced_amount), num: true }, { k: 'paid_amount', l: 'Montant réglé', f: r => fmtM(r.paid_amount), num: true },
  { k: 'hours', l: 'Heures', f: r => fmtN(r.hours, 1), num: true }, { k: 'day_headcount', l: 'Effectif du jour', num: true }, { k: 'productivity', l: 'Rendement (u/h)', f: r => fmtN(r.productivity, 3), num: true }, { k: 'labour_ratio', l: 'h / u', f: r => fmtN(r.labour_ratio, 3), num: true },
  { k: 'planned_start', l: 'Début prévu' }, { k: 'planned_finish', l: 'Fin prévue' }, { k: 'baseline_finish', l: 'Fin référence' }, { k: 'delay_days', l: 'Écart (j)', f: r => r.delay_days > 0 ? <Badge kind="bad">+{r.delay_days}</Badge> : r.delay_days ?? '—', num: true },
  { k: 'est_remaining_days', l: 'Délai restant estimé (j)', f: r => r.est_remaining_days ?? '—', num: true }, { k: 'docs_state', l: 'Fiches' }, { k: 'procurement_state', l: 'Appro.' },
  { k: 'blockers', l: 'Blocages', f: r => r.blockers.length ? <Badge kind="bad">{r.blockers.length}</Badge> : '—' }, { k: 'responsible', l: 'Responsable' },
  { k: 'alerts', l: 'Alertes', f: r => r.alerts.map((a: string) => <div key={a} className="small"><Badge kind="warn">!</Badge> {a}</div>) },
] as Col[]).map(c => [c.k, c]));
const VIEWS: Record<string, string[]> = {
  synthese: ['number', 'designation', 'unit', 'revised_qty', 'declared_qty', 'accepted_qty', 'remaining_qty', 'progress', 'value_realized', 'delay_days', 'alerts'],
  production: ['number', 'designation', 'unit', 'planned_to_date', 'day_qty', 'declared_qty', 'controlled_qty', 'accepted_qty', 'refused_qty', 'rework_qty', 'remaining_qty', 'progress', 'hours', 'day_headcount', 'productivity', 'labour_ratio', 'est_remaining_days'],
  preparation: ['number', 'designation', 'docs_state', 'procurement_state', 'blockers', 'responsible', 'planned_start'],
  planning: ['number', 'designation', 'planned_start', 'planned_finish', 'baseline_finish', 'delay_days', 'est_remaining_days', 'responsible'],
  finance: ['number', 'designation', 'unit', 'unit_price', 'revised_qty', 'accepted_qty', 'value_realized', 'attached_amount', 'invoiced_amount', 'paid_amount'],
};

export default function Production({ project }: { project: any }) {
  const [tab, setTab] = useState('tableau');
  return <div><h1>Production et suivi par numéro de prix</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['tableau', 'Tableau par prix'], ['saisies', 'Quantités saisies (contrôle / acceptation)'], ['graph', 'Productivité']]} />
    {tab === 'tableau' && <Table project={project} />}
    {tab === 'saisies' && <Entries />}
    {tab === 'graph' && <Productivity />}
  </div>;
}

function Table({ project }: { project: any }) {
  const [date, setDate] = useState(today()); const [basis, setBasis] = usePersisted('prod:basis', 'declaree');
  const [lot, setLot] = useState(''); const [loc, setLoc] = useState('');
  const [view, setView] = usePersisted('prod:view', 'synthese'); const [custom, setCustom] = usePersisted<string[] | null>('prod:custom', null);
  const [group, setGroup] = useState('lot'); const [sel, setSel] = useState<any | null>(null); const [chooser, setChooser] = useState(false);
  const lots = useOptions('lots'); const locs = useOptions('locations');
  const { data, error } = useApi<any>(P(`/production?date=${date}&basis=${basis}${lot ? '&lot_id=' + lot : ''}${loc ? '&location_id=' + loc : ''}`), [date, basis, lot, loc]);
  const cols = (view === 'perso' && custom ? custom : VIEWS[view] ?? VIEWS.synthese).map(k => COLS[k]).filter(Boolean);
  const rows = useMemo(() => [...(data?.rows ?? [])].sort((a, b) => group ? String(a[group]).localeCompare(String(b[group])) : 0), [data, group]);
  let last: any = null;
  return <div>
    <div className="row" style={{ marginBottom: 8 }}>
      <label className="f">Date<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="f">Base affichée<select value={basis} onChange={e => setBasis(e.target.value)}><option value="declaree">Déclarée</option><option value="controlee">Contrôlée</option><option value="acceptee">Acceptée</option></select></label>
      <label className="f">Lot<select value={lot} onChange={e => setLot(e.target.value)}><option value="">Tous</option>{lots.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
      <label className="f">Zone<select value={loc} onChange={e => setLoc(e.target.value)}><option value="">Toutes</option>{locs.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
      <label className="f">Vue<select value={view} onChange={e => setView(e.target.value)}><option value="synthese">Synthétique</option><option value="production">Production</option><option value="preparation">Préparation</option><option value="planning">Planning</option><option value="finance">Finance</option><option value="perso">Personnalisée</option></select></label>
      <label className="f">Regrouper<select value={group} onChange={e => setGroup(e.target.value)}><option value="">—</option><option value="lot">Par lot</option><option value="unit_norm">Par unité</option></select></label>
      <SavedFilters view="production" current={{ basis, lot, loc, view, custom, group }} onApply={c => { if (c.basis) setBasis(c.basis); setLot(c.lot ?? ''); setLoc(c.loc ?? ''); if (c.view) setView(c.view); setCustom(c.custom ?? null); setGroup(c.group ?? ''); }} />
      <button onClick={() => setChooser(!chooser)}>Colonnes…</button>
      <a className="btn" href={P(`/exports/production.xlsx?date=${date}&basis=${basis}`)}>Export Excel</a>
    </div>
    {chooser && <div className="chips card">{Object.values(COLS).map(c => <label key={c.k} className="badge"><input type="checkbox" checked={cols.some(x => x.k === c.k)} onChange={e => { const base = cols.map(x => x.k); setCustom(e.target.checked ? [...base, c.k] : base.filter(k => k !== c.k)); setView('perso'); }} /> {c.l}</label>)}</div>}
    {!data ? <Loading error={error} /> : <>
      <div className="small muted">{data.summary.method} Avancement global : <b>{fmtPct(data.summary.global_progress)}</b> (couverture {fmtPct(data.summary.coverage, 0)} ; {data.summary.prices_without_weight} prix sans montant). Prévu à date : {data.rows[0]?.planned_basis}. Les quantités d'unités différentes ne sont jamais additionnées.</div>
      {!rows.length ? <Empty>Aucun prix. Importez le bordereau (Documents et prix).</Empty> :
        <div className="tbl-wrap" style={{ maxHeight: '70vh' }}><table><thead><tr>{cols.map(c => <th key={c.k} className={c.num ? 'num' : ''}>{c.l}</th>)}</tr></thead>
          <tbody>{rows.map(r => { const head = group && r[group] !== last; last = r[group];
            return <React.Fragment key={r.price_id}>{head && <tr className="group"><td colSpan={cols.length}>{group === 'unit_norm' ? `Unité : ${r.unit_norm ?? '—'}` : r[group]}</td></tr>}
              <tr onClick={() => setSel(r)} style={{ cursor: 'pointer' }} className={sel?.price_id === r.price_id ? 'sel' : ''}>{cols.map(c => <td key={c.k} className={c.num ? 'num' : ''}>{c.f ? c.f(r) : r[c.k] ?? '—'}</td>)}</tr></React.Fragment>; })}</tbody></table></div>}
    </>}
    {sel && <div className="drawer"><div className="row" style={{ justifyContent: 'space-between' }}><h2>Prix {sel.number}</h2><button onClick={() => setSel(null)}>✕</button></div>
      <p>{sel.designation}</p>
      <dl className="dl">{Object.values(COLS).filter(c => !['number', 'designation'].includes(c.k)).map(c => <React.Fragment key={c.k}><dt>{c.l}</dt><dd>{c.f ? c.f(sel) : sel[c.k] ?? '—'}</dd></React.Fragment>)}
        <dt>Note d'avancement</dt><dd>{sel.progress_note ?? '—'}</dd><dt>Base du prévu</dt><dd>{sel.planned_basis}</dd><dt>Blocages</dt><dd>{sel.blockers.join(' ; ') || '—'}</dd>
        <dt>Cadence observée</dt><dd>{sel.daily_rate_observed == null ? '—' : `${fmtN(sel.daily_rate_observed)} ${sel.unit}/jour travaillé (hypothèse : cadence passée maintenue, mêmes ressources)`}</dd></dl>
      <ResourceTable resKey="quantity_entries" filter={{ price_id: sel.price_id }} compact title="Saisies de quantités (lignes sources)" />
    </div>}
  </div>;
}

function Entries() {
  const run = useRun(); const perms = usePerms();
  const [status, setStatus] = useState('declaree'); const [k, setK] = useState(0);
  const { data } = useApi<any[]>(P(`/r/quantity_entries?status=${status}`), [status, k]);
  const [ids, setIds] = useState<number[]>([]);
  const act = async (action: string) => {
    const body: any = { ids, action };
    if (action === 'accepter') { body.reference = prompt('Référence d\'acceptation (attachement contradictoire, visa, PV…)'); if (!body.reference) return; }
    if (action === 'refuser') { body.reason = prompt('Motif du refus'); if (!body.reason) return; }
    const r: any = await run(() => api.post(P('/quantities/transition'), body));
    if (r) { alert(`${r.done.length} traitée(s)${r.rejected.length ? `, ${r.rejected.length} refusée(s) : ${r.rejected.map((x: any) => `#${x.id} ${x.why}`).join(', ')}` : ''}`); setIds([]); setK(k + 1); }
  };
  const prices = useOptions('prices');
  const regularize = async (q: any) => {
    const delta = prompt(`Régularisation de la saisie #${q.id} (${q.quantity} ${q.unit ?? ''}, attachée) : écart à appliquer, négatif pour déduire`); if (!delta) return;
    const reason = prompt('Motif (métré contradictoire revu, erreur de saisie…)'); if (!reason) return;
    const r: any = await run(() => api.post(P(`/quantities/${q.id}/regularize`), { delta: Number(delta.replace(',', '.')), reason, date: today() }), 'Régularisation déclarée');
    if (r) { alert(`${r.note} Quantité de la saisie après régularisation : ${r.remaining_after}.`); setK(k + 1); }
  };
  return <div className="card">
    <div className="row" style={{ marginBottom: 8 }}>
      <select value={status} onChange={e => { setStatus(e.target.value); setIds([]); }}><option value="declaree">Déclarées</option><option value="controlee">Contrôlées</option><option value="acceptee">Acceptées</option><option value="refusee">Refusées</option></select>
      {perms.actions.control_quantity && <button disabled={!ids.length} onClick={() => act('controler')}>Contrôler</button>}
      {perms.actions.accept_quantity && <button className="primary" disabled={!ids.length} onClick={() => act('accepter')}>Accepter</button>}
      {perms.actions.control_quantity && <button className="danger" disabled={!ids.length} onClick={() => act('refuser')}>Refuser</button>}
      <span className="muted small">{ids.length} sélectionnée(s). Accepter enregistre la décision de l'intervenant habilité, avec sa référence.</span>
    </div>
    {!data ? <Loading /> : !data.length ? <Empty>Aucune saisie avec ce statut.</Empty> : <div className="tbl-wrap"><table><thead><tr><th><input type="checkbox" aria-label="Tout sélectionner" checked={ids.length === data.length} onChange={e => setIds(e.target.checked ? data.map(d => d.id) : [])} /></th><th>Date</th><th>Prix</th><th className="num">Quantité</th><th>Reprise</th><th>Attachée</th><th>Référence / motif</th><th /></tr></thead>
      <tbody>{data.map(q => <tr key={q.id}><td><input type="checkbox" checked={ids.includes(q.id)} onChange={e => setIds(e.target.checked ? [...ids, q.id] : ids.filter(x => x !== q.id))} aria-label={`Sélectionner ${q.id}`} /></td>
        <td>{q.date}</td><td>{prices.find(p => p.id === q.price_id)?.label ?? q.price_id}</td><td className="num">{fmtN(q.quantity, 3)} {q.unit}</td><td>{q.is_rework ? <Badge kind="warn">reprise</Badge> : ''}</td><td>{q.attachment_id ? `#${q.attachment_id}` : '—'}</td><td className="small">{q.corrects_entry_id ? <Badge kind="info">régularise #{q.corrects_entry_id}</Badge> : null} {q.acceptance_reference ?? q.refusal_reason ?? ''}</td>
        <td>{q.attachment_id && perms.actions.accept_quantity ? <button className="small" onClick={() => regularize(q)}>Régulariser</button> : null}</td></tr>)}</tbody></table></div>}
  </div>;
}

function Productivity() {
  const { data } = useApi<any[]>(P('/charts/productivity'));
  const byPrice = useMemo(() => { const m = new Map<string, any[]>(); for (const r of data ?? []) m.set(`${r.number} (${r.unit}/h)`, [...(m.get(`${r.number} (${r.unit}/h)`) ?? []), r]); return [...m]; }, [data]);
  if (!data) return <Loading />;
  if (!byPrice.length) return <Empty>Aucune heure affectée à un prix : la productivité n'est pas calculable.</Empty>;
  return <div className="grid wide">{byPrice.map(([name, rows]) => <ChartView key={name} title={`Productivité — ${name}`} kind="bar" labels={rows.map(r => r.week_start)} unit={name.split('(')[1]?.replace(')', '')}
    series={[{ label: 'Quantité / heure affectée', data: rows.map(r => r.productivity) }]} note="Activité homogène = un même prix (une seule unité). Semaine ISO, quantités déclarées non reprises." />)}</div>;
}
