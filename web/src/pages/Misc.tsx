import React, { useMemo, useState } from 'react';
import { api, P } from '../api';
import { ResourceTable, usePerms } from '../resource';
import { Tabs, Badge, useApi, Loading, fmtN, fmtM, today, useRun, Empty, Status } from '../ui';
import { ChartView } from '../Chart';
import { OPTIONS } from '../../../shared/resources';

export function Workforce() {
  const [tab, setTab] = useState('graph');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const { data } = useApi<any>(P(`/charts/workforce?${from ? 'from=' + from : ''}&${to ? 'to=' + to : ''}`), [from, to]);
  const trades = useMemo(() => {
    if (!data) return { labels: [] as string[], series: [] as any[] };
    const dates = [...new Set(data.by_trade.map((x: any) => x.date))].sort() as string[];
    const names = [...new Set(data.by_trade.map((x: any) => x.trade))] as string[];
    const top = names.slice(0, 7);
    return { labels: dates, series: [...top, ...(names.length > 7 ? ['Autres'] : [])].map(n => ({ label: n, stack: 's', data: dates.map(d => { const rows = data.by_trade.filter((x: any) => x.date === d && (n === 'Autres' ? !top.includes(x.trade) : x.trade === n)); return rows.length ? rows.reduce((s: number, r: any) => s + r.headcount, 0) : null; }) })) };
  }, [data]);
  return <div><h1>Effectifs</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['graph', 'Indicateurs'], ['companies', 'Entreprises'], ['teams', 'Équipes'], ['workers', 'Ouvriers']]} />
    {tab === 'graph' && <>
      <div className="row"><label className="f">Du<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label className="f">Au<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label></div>
      {!data ? <Loading /> : <div className="grid wide">
        <ChartView title="Effectif présent par métier (personnes)" kind="bar" labels={trades.labels} series={trades.series} unit="personnes" />
        <ChartView title="Heures par jour" kind="bar" labels={data.by_day.map((x: any) => x.date)} unit="h" series={[{ label: 'Normales', data: data.by_day.map((x: any) => x.hn), stack: 'h' }, { label: 'Supplémentaires', data: data.by_day.map((x: any) => x.ho), stack: 'h' }]} note="Heures improductives incluses dans les heures pointées ; détail ci-dessous." />
        <div className="card"><h3>Par entreprise</h3><table><thead><tr><th>Entreprise</th><th className="num">Hommes-jours</th><th className="num">Heures</th></tr></thead><tbody>{data.by_company.map((c: any) => <tr key={c.company}><td>{c.company}</td><td className="num">{fmtN(c.man_days, 0)}</td><td className="num">{fmtN(c.hours, 1)}</td></tr>)}</tbody></table></div>
        <div className="card"><h3>Heures improductives par motif</h3>{!data.unproductive.length ? <Empty>Aucune</Empty> : <table><tbody>{data.unproductive.map((u: any) => <tr key={u.reason}><td>{u.reason}</td><td className="num">{fmtN(u.hours, 1)} h</td></tr>)}</tbody></table>}
          <h3>Absences par motif</h3>{!data.absences.length ? <Empty>Aucune</Empty> : <table><tbody>{data.absences.map((u: any) => <tr key={u.reason}><td>{u.reason}</td><td className="num">{u.n}</td></tr>)}</tbody></table>}</div>
        <div className="card"><h3>Incohérences heures pointées / affectées ({data.inconsistencies.length})</h3>{!data.inconsistencies.length ? <Empty>Aucune</Empty> : <div className="tbl-wrap" style={{ maxHeight: 260 }}><table><tbody>{data.inconsistencies.slice(0, 200).map((i: any) => <tr key={i.id}><td><a href={`#/p/${location.hash.split('/')[2]}/journal?date=${i.date}`}>{i.date}</a></td><td>{i.who}</td><td>{i.message}</td></tr>)}</tbody></table></div>}</div>
      </div>}
    </>}
    {tab === 'companies' && <ResourceTable resKey="companies" />}
    {tab === 'teams' && <ResourceTable resKey="teams" />}
    {tab === 'workers' && <ResourceTable resKey="workers" />}
  </div>;
}

export function Purchasing() {
  const [tab, setTab] = useState('etat'); const run = useRun(); const perms = usePerms();
  const { data } = useApi<any>(P(`/charts/purchasing?date=${today()}`), [tab]);
  const NEXT: Record<string, [string, string][]> = { brouillon: [['a_valider', 'Soumettre à validation']], a_valider: [['validee', 'Valider'], ['brouillon', 'Renvoyer en brouillon']], validee: [['envoyee', 'Marquer envoyée']], envoyee: [['livree_partiellement', 'Livrée partiellement'], ['livree', 'Livrée']], livree_partiellement: [['livree', 'Livrée']] };
  return <div><h1>Achats, stocks et moyens</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['etat', 'État des stocks et alertes'], ['materiaux', 'Matériaux et ratios'], ['da', 'Demandes d\'achat'], ['cmd', 'Commandes'], ['liv', 'Livraisons et réceptions'], ['mvt', 'Mouvements de stock'], ['moyens', 'Matériels et stockage']]} />
    {tab === 'etat' && (!data ? <Loading /> : <>
      <div className="card"><h3>Commandes critiques (à passer sous 21 jours selon le rétroplanning)</h3>{!data.critical_orders.length ? <Empty>Aucune</Empty> : <ul>{data.critical_orders.map((c: any) => <li key={c.id}>{c.late ? <Badge kind="bad">en retard</Badge> : <Badge kind="warn">proche</Badge>} {c.title} ({c.task}) — commander au plus tard le {c.order_latest} — approbation : <Status v={c.approval_status} labels={OPTIONS.prereqStatus} /></li>)}</ul>}</div>
      <div className="card"><h3>Livraisons attendues</h3>{!data.expected_deliveries.length ? <Empty>Aucune</Empty> : <ul>{data.expected_deliveries.map((d: any) => <li key={d.number}>{d.late && <Badge kind="bad">retard</Badge>} {d.number} — {d.supplier} — attendue le {d.expected_date ?? '—'} (<Status v={d.status} labels={OPTIONS.poStatus} />)</li>)}</ul>}</div>
      <div className="tbl-wrap"><table><thead><tr><th>Matériau</th><th>U</th><th className="num">Commandé</th><th className="num">Livré</th><th className="num">Conforme</th><th className="num">À contrôler</th><th className="num">Consommé</th><th className="num">Pertes</th><th className="num">Réservé</th><th className="num">Disponible</th><th className="num">À recevoir</th><th className="num">Besoin restant</th><th>Alertes</th></tr></thead>
        <tbody>{data.stock.map((s: any) => <tr key={s.material_id}><td>{s.code} — {s.name}</td><td>{s.unit}</td>{['ordered', 'delivered', 'conform', 'pending_control', 'consumed', 'lost', 'reserved', 'available', 'incoming'].map(k => <td key={k} className="num">{fmtN(s[k])}</td>)}
          <td className="num" title={s.need_notes.join(' ; ')}>{s.remaining_need == null ? 'n.c.' : fmtN(s.remaining_need)}</td><td className="small">{s.alerts.map((a: string) => <div key={a}><Badge kind={a.startsWith('Rupture') ? 'bad' : 'warn'}>!</Badge> {a}</div>)}</td></tr>)}</tbody></table></div>
      <p className="small muted">Disponible = conforme − consommé − pertes − retours fournisseur + retours en stock + ajustements − réservé. Besoin restant = Σ (quantité révisée − réalisée) × ratio × (1 + taux de perte justifié).</p>
    </>)}
    {tab === 'materiaux' && <><ResourceTable resKey="materials" /><ResourceTable resKey="material_prices" /></>}
    {tab === 'da' && <ResourceTable resKey="purchase_requests" />}
    {tab === 'cmd' && <><ResourceTable resKey="purchase_orders" actions={(po, reload) => (NEXT[po.status] ?? []).map(([s, l]) => (s !== 'validee' || perms.actions.approve_po) && <button key={s} className="small" onClick={async () => { if (await run(() => api.post(P(`/purchase_orders/${po.id}/status`), { status: s }), 'Statut mis à jour')) reload(); }}>{l}</button>)} /><ResourceTable resKey="po_lines" /></>}
    {tab === 'liv' && <ResourceTable resKey="deliveries" />}
    {tab === 'mvt' && <ResourceTable resKey="stock_moves" />}
    {tab === 'moyens' && <><ResourceTable resKey="equipment" /><ResourceTable resKey="storage_areas" /></>}
  </div>;
}

export function Quality() {
  const [tab, setTab] = useState('cp');
  return <div><h1>Qualité, sécurité et réception</h1>
    <p className="small muted">L'application trace les contrôles et leurs preuves ; elle ne produit aucune attestation de conformité réglementaire.</p>
    <Tabs value={tab} onChange={setTab} tabs={[['cp', 'Points de contrôle / d\'arrêt'], ['nc', 'Non-conformités'], ['sec', 'Sécurité'], ['supports', 'Réceptions de supports'], ['reserves', 'Réserves'], ['doe', 'DOE']]} />
    {tab === 'cp' && <ResourceTable resKey="control_points" />}
    {tab === 'nc' && <ResourceTable resKey="nonconformities" />}
    {tab === 'sec' && <ResourceTable resKey="safety_incidents" />}
    {tab === 'supports' && <ResourceTable resKey="handovers" />}
    {tab === 'reserves' && <ResourceTable resKey="punch_items" />}
    {tab === 'doe' && <ResourceTable resKey="doe_items" />}
  </div>;
}

export function Optimisation() {
  const [tab, setTab] = useState('auto'); const run = useRun(); const perms = usePerms();
  const { data: sug } = useApi<any[]>(P(`/optimisation/suggestions?date=${today()}`));
  const [k, setK] = useState(0); const [res, setRes] = useState<any | null>(null); const [sel, setSel] = useState<number[]>([]);
  return <div><h1>Optimisation et aide à la décision</h1>
    <div className="alert info small">Les propositions s'appuient sur les données enregistrées ; « observation » = mesuré, « estimation » = extrapolé. Aucune proposition ne modifie le planning : seul un scénario appliqué explicitement (et motivé) modifie le planning courant ; la référence approuvée reste intacte. Aucune économie par suppression de contrôles ou réduction d'exigences.</div>
    <Tabs value={tab} onChange={setTab} tabs={[['auto', 'Propositions détectées'], ['actions', 'Actions priorisées'], ['scen', 'Scénarios']]} />
    {tab === 'auto' && (!sug ? <Loading /> : !sug.length ? <Empty>Aucun problème détecté avec les données actuelles.</Empty> : <div className="tbl-wrap"><table><thead><tr><th>P</th><th>Problème</th><th>Données justificatives</th><th>Nature</th><th>Prix / tâches</th><th>Options</th><th>Risques</th><th>Gain estimé</th><th /></tr></thead>
      <tbody>{sug.map((s, i) => <tr key={i}><td>{s.priority}</td><td>{s.problem}</td><td className="small">{s.evidence}</td><td><Badge kind={s.evidence_type === 'observation' ? 'info' : 'warn'}>{s.evidence_type}</Badge></td><td className="small">{s.price_refs} {s.task_refs}</td><td className="small">{s.options}</td><td className="small">{s.risks}</td><td className="small">{s.estimated_gain}</td>
        <td>{perms.write.actions && <button className="small" onClick={async () => { await run(() => api.post(P('/r/actions'), { priority: s.priority, problem: s.problem, evidence: s.evidence, evidence_type: s.evidence_type, price_refs: s.price_refs, task_refs: s.task_refs, options: s.options, prerequisites: s.prerequisites, risks: s.risks, estimated_gain: s.estimated_gain, responsible: s.responsible }), 'Action enregistrée'); }}>Enregistrer comme action</button>}</td></tr>)}</tbody></table></div>)}
    {tab === 'actions' && <ResourceTable resKey="actions" />}
    {tab === 'scen' && <>
      <p className="small">Leviers : découpage par zones / chevauchement réalisable (lag négatif DD), réaffectation d'équipes (durée), anticipation des soumissions et achats, lissage, réduction des attentes, commande groupée, traitement des blocages critiques. Modifications au format JSON (ex. <code>[{'{'}"task_id":7,"duration_days":8{'}'},{'{'}"dependency_id":3,"lag_days":-2{'}'}]</code>).</p>
      <ResourceTable resKey="scenarios" reloadKey={k} actions={(s, reload) => <>
        <input type="checkbox" checked={sel.includes(s.id)} onChange={e => setSel(e.target.checked ? [...sel, s.id] : sel.filter(x => x !== s.id))} aria-label="Combiner" />
        <button className="small" onClick={async () => { const r = await run(() => api.post(P(`/scenarios/${s.id}/evaluate`))); if (r) { setRes({ name: s.name, ...r }); reload(); } }}>Évaluer</button>
        {perms.actions.apply_scenario && s.status !== 'applique' && <button className="small" onClick={async () => { const reason = prompt('Décision / motif d\'application (journalisé)'); if (reason && await run(() => api.post(P(`/scenarios/${s.id}/apply`), { reason }), 'Scénario appliqué au planning courant')) reload(); }}>Appliquer…</button>}
      </>} />
      {sel.length > 1 && <button onClick={async () => { const r = await run(() => api.post(P('/scenarios/combine'), { ids: sel })); if (r) setRes({ name: 'Combinaison', combine: r }); }}>Comparer la combinaison des {sel.length} scénarios</button>}
      {res && <div className="card"><h3>Résultat — {res.name}</h3>
        {res.combine ? <><p>Gains individuels (j calendaires) : {res.combine.individual.map((x: any) => `${x.name} : ${x.delta}`).join(' ; ')}</p><p>Somme des gains individuels : {res.combine.sum_of_individual} j — effet combiné recalculé : <b>{res.combine.combined_delta} j</b>.</p><p className="small muted">{res.combine.note}</p></> :
          <><p>Scénario de référence : fin {res.finish_before} — scénario proposé : fin <b>{res.finish_after}</b> ({res.finish_delta_calendar_days} j calendaires). Coût supplémentaire estimé : {fmtM(res.extra_cost)}.</p>
            {res.reading && <div className="alert warn">{res.reading}</div>}
            {res.errors?.map((e: any, i: number) => <div key={i} className="alert bad">{e.message}</div>)}
            <p className="small">{res.moved.length} tâche(s) déplacée(s) ; chemin critique avant : {res.critical_before.length} tâches, après : {res.critical_after.length}.</p></>}
      </div>}
    </>}
  </div>;
}

export function Reports() {
  const [d, setD] = useState(today());
  return <div><h1>Rapports et exports</h1>
    <div className="card"><div className="row"><label className="f">Date<input type="date" value={d} onChange={e => setD(e.target.value)} /></label></div>
      <h3>Réunion de chantier</h3>
      <div className="row"><a className="btn primary" href={P(`/exports/report-daily.pdf?date=${d}`)}>Rapport journalier (PDF)</a><a className="btn primary" href={P(`/exports/report-weekly.pdf?date=${d}`)}>Rapport hebdomadaire — 7 jours jusqu'au {d} (PDF)</a></div>
      <p className="small muted">Les rapports reprennent effectifs, quantités, blocages, prérequis ouverts, non-conformités et les actions / décisions avec responsables et échéances.</p>
      <h3>Exports Excel</h3>
      <div className="row"><a className="btn" href={P(`/exports/production.xlsx?date=${d}&basis=declaree`)}>Tableau de production (déclaré)</a><a className="btn" href={P(`/exports/production.xlsx?date=${d}&basis=acceptee`)}>Tableau de production (accepté)</a><a className="btn" href={P('/exports/prices.xlsx')}>Bordereau des prix</a><a className="btn" href={P('/exports/schedule.xlsx')}>Planning</a></div>
      <p className="small muted">Les situations s'exportent depuis Finances → Situations. Dans les exports, une cellule vide signifie « donnée absente », jamais zéro.</p>
    </div>
  </div>;
}
