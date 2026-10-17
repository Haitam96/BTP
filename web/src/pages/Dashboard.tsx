import React, { useState } from 'react';
import { P } from '../api';
import { useApi, Kpi, fmtM, fmtPct, fmtN, Loading, today } from '../ui';
import { ChartView } from '../Chart';
import { go } from '../App';

export default function Dashboard({ project }: { project: any }) {
  const [date, setDate] = useState(today());
  const [basis, setBasis] = useState('declaree');
  const { data: d, error } = useApi(P(`/dashboard?date=${date}&basis=${basis}`), [date, basis]);
  const { data: sc } = useApi(P(`/charts/scurve?basis=${basis}`), [basis]);
  const { data: wf } = useApi(P('/charts/workforce'));
  const { data: pg } = useApi(P(`/charts/progress?date=${date}&basis=${basis}`), [date, basis]);
  if (!d) return <Loading error={error} />;
  const pid = project.id;
  const pr = d.progress;
  return <div>
    <div className="row" style={{ marginBottom: 10 }}>
      <h1 style={{ margin: 0, flex: 1 }}>Synthèse</h1>
      <label className="f">Date<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="f">Base des quantités<select value={basis} onChange={e => setBasis(e.target.value)}><option value="declaree">Déclarées</option><option value="controlee">Contrôlées</option><option value="acceptee">Acceptées</option></select></label>
    </div>
    <div className="muted small">Données au {date}, calculées le {new Date(d.updated_at).toLocaleString('fr-FR')}. {pr.method}</div>
    <div className="grid" style={{ marginTop: 10 }}>
      <Kpi label="Avancement global (pondéré montants)" value={fmtPct(pr.global_progress)} sub={`Couverture ${fmtPct(pr.coverage, 0)} des montants ; ${pr.prices_without_weight} prix sans montant`} />
      <Kpi label={`Valeur de production cumulée (${project.currency})`} value={fmtM(pr.value_realized)} sub="Valeur contractuelle, ≠ coût réel, ≠ somme exigible" />
      <Kpi label="Marché révisé (prix × qtés)" value={fmtM(d.contract.revised_total)} sub={`${d.contract.prices_without_amount} prix sans montant calculable`} />
      <Kpi label="Facturé (situations approuvées) / réglé" value={`${fmtM(d.invoiced_cumulative)}`} sub={`Réglé : ${fmtM(d.paid_cumulative)}`} />
      <Kpi label={`Effectif du ${date}`} value={fmtN(d.workforce_day.head, 0)} sub={`${fmtN(d.workforce_day.hours, 1)} h pointées${d.last_report ? ` — dernier journal ${d.last_report.date} (${d.last_report.status})` : ' — aucun journal'}`} />
      <Kpi label="Fin calculée / délai contractuel" value={d.schedule.finish ?? 'non calculable'} sub={`Délai : ${d.schedule.deadline ?? 'non renseigné'} — ${d.schedule.critical} tâches critiques${d.schedule.errors ? ` — ${d.schedule.errors} erreur(s)` : ''}`} />
    </div>
    <div className="card"><h3>À traiter</h3><div className="chips">
      {[['Points à arbitrer / hypothèses', d.open.issues, 'documents'], ['Prix non validés', d.open.prices_unvalidated, 'documents'], ['Fiches refusées / à resoumettre', d.open.prereq_refused, 'preparation'], ['Fiches en attente de visa', d.open.prereq_waiting, 'preparation'],
        ['Quantités à contrôler', d.open.quantities_to_control, 'production'], ['Blocages ouverts', d.open.blockers, 'journal'], ['Non-conformités ouvertes', d.open.nc_open, 'qualite'], ['Sécurité ouverts', d.open.safety_open, 'qualite'], ['Réserves ouvertes', d.open.punch_open, 'qualite']]
        .map(([l, n, p]) => <a key={l as string} className={`badge ${Number(n) ? 'warn' : 'good'}`} href={`#/p/${pid}/${p}`}>{l} : {n}</a>)}
    </div>
    {d.alerts_prices.length > 0 && <><h3>Prix en alerte</h3><ul className="small">{d.alerts_prices.map((a: any) => <li key={a.price_id}><a href={`#/p/${pid}/production`}>{a.number}</a> — {a.alerts.join(' ; ')}</li>)}</ul></>}
    </div>
    <div className="grid wide">
      {sc && <ChartView title="Courbe en S — valeur prévue et réalisée" unit={project.currency} labels={sc.points.map((p: any) => p.date)}
        series={[{ label: `Prévu (${sc.reference ?? '—'})`, data: sc.points.map((p: any) => p.planned), dashed: true }, { label: `Réalisé (${basis})`, data: sc.points.map((p: any) => p.realized) }]}
        note={<>Pondération : {sc.weighting}. {sc.excluded_links ? `${sc.excluded_links} lien(s) exclu(s) faute de quantité, PU ou dates.` : ''} {sc.realized_outside_scope ? `Réalisé hors périmètre de la courbe : ${fmtM(sc.realized_outside_scope)}.` : ''} {sc.note ?? ''}</>}
        onPick={() => go(`#/p/${pid}/production`)} />}
      {wf && <ChartView title="Effectifs et heures par jour" kind="bar" labels={wf.by_day.map((x: any) => x.date)} series={[{ label: 'Effectif présent', data: wf.by_day.map((x: any) => x.headcount) }]} unit="personnes"
        note={`${wf.inconsistencies.length} incohérence(s) heures pointées / allouées`} onPick={i => go(`#/p/${pid}/journal?date=${wf.by_day[i].date}`)} />}
      {pg && <ChartView title="Avancement par lot" kind="bar" percent labels={pg.by_lot.map((x: any) => x.lot)} series={[{ label: 'Avancement', data: pg.by_lot.map((x: any) => x.progress) }]} note={pg.method} onPick={() => go(`#/p/${pid}/production`)} />}
      {pg && <ChartView title="Avancement par zone (quantités allouées par zone)" kind="bar" percent labels={pg.by_zone.map((x: any) => x.zone)} series={[{ label: 'Avancement', data: pg.by_zone.map((x: any) => x.progress) }]} />}
    </div>
  </div>;
}
