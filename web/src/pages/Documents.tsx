import React, { useEffect, useState } from 'react';
import { api, P, R } from '../api';
import { ResourceTable, usePerms, Uploader, invalidate, RefLabel } from '../resource';
import { Tabs, Modal, Status, useRun, Badge, fmtM, fmtN, Empty, useApi } from '../ui';
import { OPTIONS } from '../../../shared/resources';

export default function Documents() {
  const [tab, setTab] = useState('prix');
  return <div>
    <h1>Documents et référentiel des prix</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['prix', 'Prix du marché'], ['docs', 'Pièces et versions'], ['imports', 'Imports contrôlés'], ['clauses', 'Clauses du CPS'], ['hierarchie', 'Hiérarchie des pièces'], ['issues', 'Hypothèses et arbitrages'], ['lots', 'Lots']]} />
    {tab === 'prix' && <Prices />}
    {tab === 'docs' && <Docs />}
    {tab === 'imports' && <Imports />}
    {tab === 'clauses' && <Clauses />}
    {tab === 'hierarchie' && <Hierarchy />}
    {tab === 'issues' && <ResourceTable resKey="issues" />}
    {tab === 'lots' && <ResourceTable resKey="lots" />}
  </div>;
}

function Prices() {
  const [sel, setSel] = useState<any | null>(null);
  const [k, setK] = useState(0);
  const [supp, setSupp] = useState(false);
  const perms = usePerms();
  return <>
    <div className="row" style={{ marginBottom: 8 }}>
      <a className="btn small" href={P('/exports/prices.xlsx')}>Exporter le bordereau (Excel)</a>
      {perms.actions.validate_price && <button className="small" onClick={() => setSupp(true)}>+ Travaux supplémentaires (prix non approuvé)</button>}
    </div>
    <ResourceTable resKey="prices" reloadKey={k} onRow={setSel} actions={(r, reload) => r.extraction_status !== 'valide' && perms.actions.validate_price ? <ValidateBtn id={r.id} onDone={reload} /> : null} />
    {sel && <PriceDrawer price={sel} onClose={() => { setSel(null); setK(k + 1); }} />}
    {supp && <SupplementaryForm onClose={() => { setSupp(false); setK(k + 1); }} />}
  </>;
}
function ValidateBtn({ id, onDone }: { id: number; onDone: () => void }) {
  const run = useRun();
  return <button className="small" onClick={async () => { if (await run(() => api.post(P(`/prices/${id}/validate`)), 'Prix validé')) onDone(); }}>Valider</button>;
}
function SupplementaryForm({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState<any>({ price_kind: 'unitaire' }); const run = useRun();
  const { data: changes } = useApi<any[]>(R('changes'));
  return <Modal title="Travaux supplémentaires — prix provisoire" onClose={onClose}>
    <div className="alert warn">Ce prix reste « travaux supplémentaires NON approuvés » et n'est pas facturable tant que l'avenant / l'ordre de service correspondant n'est pas approuvé avec un prix fixé.</div>
    <div className="form">
      <label className="f">N° provisoire *<input value={v.number ?? ''} onChange={e => setV({ ...v, number: e.target.value })} /></label>
      <label className="f full">Désignation *<textarea value={v.designation ?? ''} onChange={e => setV({ ...v, designation: e.target.value })} /></label>
      <label className="f">Unité<input value={v.unit ?? ''} onChange={e => setV({ ...v, unit: e.target.value })} /></label>
      <label className="f">PU proposé (vide = non fixé)<input value={v.unit_price ?? ''} onChange={e => setV({ ...v, unit_price: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')) })} /></label>
      <label className="f">Modification liée<select value={v.change_id ?? ''} onChange={e => setV({ ...v, change_id: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{changes?.map(c => <option key={c.id} value={c.id}>{c.reference} — {c.title}</option>)}</select></label>
    </div>
    <button className="primary" style={{ marginTop: 10 }} onClick={async () => { if (await run(() => api.post(P('/prices/supplementary'), v), 'Prix provisoire créé')) { invalidate('prices'); onClose(); } }}>Créer</button>
  </Modal>;
}

function PriceDrawer({ price, onClose }: { price: any; onClose: () => void }) {
  const { data: hist } = useApi<any[]>(P(`/prices/${price.id}/history`));
  const { data: prod } = useApi<any>(P(`/production?basis=declaree`));
  const row = prod?.rows.find((r: any) => r.price_id === price.id);
  return <div className="drawer" role="dialog" aria-label="Détail du prix">
    <div className="row" style={{ justifyContent: 'space-between' }}><h2>Prix {price.number}</h2><button onClick={onClose}>✕</button></div>
    <p>{price.designation}</p>
    <dl className="dl">
      <dt>Unité</dt><dd>{price.unit ?? '—'} ({price.unit_norm ?? '—'})</dd>
      <dt>Nature</dt><dd><Status v={price.price_kind} labels={OPTIONS.priceKind} /></dd>
      <dt>Quantité contractuelle</dt><dd>{price.contract_qty == null ? <Badge kind="warn">absente</Badge> : fmtN(price.contract_qty)} <span className="muted small">{price.contract_qty_source}</span></dd>
      <dt>Prix unitaire</dt><dd>{price.unit_price == null ? <Badge kind="warn">prix absent</Badge> : `${fmtM(price.unit_price)} ${price.currency} ${price.tax_regime ?? ''}`}</dd>
      <dt>Origine</dt><dd><Status v={price.origin} labels={OPTIONS.priceOrigin} /></dd>
      <dt>Statut / confiance</dt><dd><Status v={price.extraction_status} labels={OPTIONS.extraction} /> {price.confidence != null && `confiance ${Math.round(price.confidence * 100)} %`}</dd>
      <dt>Source</dt><dd>{price.source_doc_version_id ? <RefLabel res="document_versions" id={price.source_doc_version_id} /> : '—'} — {price.source_location ?? '—'}</dd>
      <dt>Extrait justificatif</dt><dd className="small">{price.source_excerpt ?? '—'}</dd>
      {['measurement_rules', 'included', 'excluded', 'materials', 'tests_required', 'documents_required', 'payment_conditions'].map(k => price[k] ? <React.Fragment key={k}><dt>{k.replace(/_/g, ' ')}</dt><dd className="small">{price[k]}</dd></React.Fragment> : null)}
    </dl>
    {row && <><h3>Suivi</h3><dl className="dl">
      <dt>Qté révisée</dt><dd>{fmtN(row.revised_qty)} (variation approuvée {fmtN(row.approved_variation)})</dd>
      <dt>Déclarée / acceptée</dt><dd>{fmtN(row.declared_qty)} / {fmtN(row.accepted_qty)}</dd>
      <dt>Avancement</dt><dd>{row.progress == null ? row.progress_note : `${(row.progress * 100).toFixed(1)} %`}</dd>
      <dt>Alertes</dt><dd>{row.alerts.length ? row.alerts.join(' ; ') : '—'}</dd>
    </dl></>}
    {price.price_kind === 'forfait' && <ResourceTable resKey="price_milestones" filter={{ price_id: price.id }} title="Jalons du forfait (règles validées)" compact actions={(m, reload) => <MilestoneActions m={m} reload={reload} />} />}
    <h3>Historique des valeurs</h3>
    {!hist?.length ? <Empty>Aucun historique</Empty> : <div className="tbl-wrap"><table><thead><tr><th>Date</th><th>Champ</th><th>Ancienne</th><th>Nouvelle</th><th>Source / motif</th><th>Par</th></tr></thead>
      <tbody>{hist.map(h => <tr key={h.id}><td>{h.changed_at}</td><td>{h.field}</td><td className="small">{h.old_value ?? '—'}</td><td className="small">{h.new_value ?? '—'}</td><td className="small">{h.source} {h.reason ? `— ${h.reason}` : ''}</td><td>{h.user_name}</td></tr>)}</tbody></table></div>}
  </div>;
}
export function MilestoneActions({ m, reload }: { m: any; reload: () => void }) {
  const run = useRun(); const perms = usePerms();
  return <>
    {m.status === 'a_faire' && <button className="small" onClick={async () => { if (await run(() => api.post(P(`/milestones/${m.id}/declare`), {}), 'Jalon déclaré')) reload(); }}>Déclarer</button>}
    {m.status === 'declare' && perms.actions.accept_quantity && <button className="small" onClick={async () => { const ref = prompt('Référence d\'acceptation (attachement, PV…)'); if (ref && await run(() => api.post(P(`/milestones/${m.id}/accept`), { reference: ref }), 'Jalon accepté')) reload(); }}>Accepter</button>}
  </>;
}

function Docs() {
  const [sel, setSel] = useState<any | null>(null); const [k, setK] = useState(0);
  return <>
    <ResourceTable resKey="documents" onRow={setSel} />
    {sel && <Modal title={`Versions — ${sel.title}`} onClose={() => setSel(null)} wide>
      <div className="row"><Uploader label="Déposer une nouvelle version" extra={{ document_id: String(sel.id) }} onDone={() => setK(k + 1)} />
        <span className="muted small">Une nouvelle version ne remplace jamais l'ancienne : elle est conservée avec le statut « remplacée ». Formats : PDF (texte ou scanné), Excel .xlsx, Word .docx, CSV. Fichiers à macros refusés.</span></div>
      <ResourceTable resKey="document_versions" filter={{ document_id: sel.id }} reloadKey={k} compact actions={v => v.file_id ? <a className="btn small" href={P(`/files/${v.file_id}/download`)}>Télécharger</a> : null} />
    </Modal>}
  </>;
}

function Imports() {
  const [list, setList] = useState<any[]>([]); const [open, setOpen] = useState<number | null>(null); const [start, setStart] = useState(false);
  const load = () => api.get(P('/imports')).then(setList);
  useEffect(() => { load(); }, []);
  const perms = usePerms();
  return <div className="card">
    <div className="row" style={{ justifyContent: 'space-between' }}><h3>Imports</h3>{perms.actions.validate_import && <button className="primary small" onClick={() => setStart(true)}>+ Nouvel import</button>}</div>
    <p className="small muted">Le contenu des pièces est lu comme une donnée : extraction → prévisualisation → correction ligne par ligne → validation humaine. Rien n'est écrit dans le référentiel avant validation.</p>
    {!list.length ? <Empty>Aucun import. Déposez d'abord la pièce (onglet « Pièces et versions »), puis lancez un import.</Empty> :
      <div className="tbl-wrap"><table><thead><tr><th>#</th><th>Pièce</th><th>Cible</th><th>Méthode</th><th>Statut</th><th className="num">Lignes</th><th className="num">À vérifier</th><th>Créé le</th></tr></thead>
        <tbody>{list.map(b => <tr key={b.id} onClick={() => setOpen(b.id)} style={{ cursor: 'pointer' }}><td>{b.id}</td><td>{b.doc_title} v{b.version_label}</td><td>{b.target}</td><td>{b.parser}</td><td><Status v={b.status} /></td><td className="num">{b.stats?.total ?? b.stats?.clauses ?? '—'}</td><td className="num">{b.stats?.a_verifier ?? '—'}</td><td>{b.created_at}</td></tr>)}</tbody></table></div>}
    {start && <NewImport onClose={id => { setStart(false); load(); if (id) setOpen(id); }} />}
    {open && <ImportPreview id={open} onClose={() => { setOpen(null); load(); }} />}
  </div>;
}

function NewImport({ onClose }: { onClose: (id?: number) => void }) {
  const { data: versions } = useApi<any[]>(R('document_versions'));
  const [vid, setVid] = useState<number | null>(null); const [target, setTarget] = useState('prix');
  const [grid, setGrid] = useState<any | null>(null); const [sheet, setSheet] = useState(''); const [hr, setHr] = useState<number>(0); const [map, setMap] = useState<Record<string, number | undefined>>({});
  const [busy, setBusy] = useState(false); const run = useRun();
  const loadGrid = async (id: number) => { setGrid(null); const g = await run(() => api.get(P(`/imports/grid/${id}`))); if (g) { setGrid(g); const s = g.sheets[0]; if (s) { setSheet(s.name); setHr(s.detected?.headerRow ?? 0); setMap(s.detected?.map ?? {}); } } };
  const current = grid?.sheets.find((s: any) => s.name === sheet);
  const COLS: [string, string][] = [['number', 'N° prix'], ['designation', 'Désignation'], ['unit', 'Unité'], ['quantity', 'Quantité'], ['unit_price', 'Prix unitaire'], ['amount', 'Montant']];
  return <Modal title="Nouvel import" onClose={() => onClose()} wide>
    <div className="form">
      <label className="f">Pièce (version)<select value={vid ?? ''} onChange={e => { const v = Number(e.target.value) || null; setVid(v); if (v) loadGrid(v); }}><option value="">—</option>{versions?.filter(v => v.file_id).map(v => <option key={v.id} value={v.id}>{v._label}</option>)}</select></label>
      <label className="f">Cible<select value={target} onChange={e => setTarget(e.target.value)}><option value="prix">Prix (BPU / bordereau)</option><option value="quantites">Quantités (DQE / détail estimatif)</option><option value="clauses">Clauses (CPS)</option></select></label>
    </div>
    {grid && <div style={{ marginTop: 10 }}>
      {grid.messages.map((m: string) => <div key={m} className="alert warn">{m}</div>)}
      <div className="small muted">Méthode de lecture : {grid.parser}</div>
      {target === 'prix' && grid.descriptif_count > 0 && <div className="alert info">Pièce descriptive détectée : {grid.descriptif_count} prix lus par leurs titres « PRIX n » (sommaire ou numérotation automatique Word), avec unité et règles de métré. Les tableaux ci-dessous ne seront pas utilisés.</div>}
      {target !== 'clauses' && grid.sheets.length > 0 && !(target === 'prix' && grid.descriptif_count > 0) && <>
        <div className="form" style={{ marginTop: 8 }}>
          <label className="f">Feuille / tableau<select value={sheet} onChange={e => { setSheet(e.target.value); const s = grid.sheets.find((x: any) => x.name === e.target.value); setHr(s?.detected?.headerRow ?? 0); setMap(s?.detected?.map ?? {}); }}>{grid.sheets.map((s: any) => <option key={s.name}>{s.name}</option>)}</select></label>
          <label className="f">Ligne d'en-tête (1 = première)<input type="number" min={1} value={hr + 1} onChange={e => setHr(Number(e.target.value) - 1)} /></label>
          {COLS.map(([k, l]) => <label key={k} className="f">Colonne « {l} »<select value={map[k] ?? ''} onChange={e => setMap({ ...map, [k]: e.target.value === '' ? undefined : Number(e.target.value) })}><option value="">— absente —</option>{(current?.rows[hr] ?? []).map((h: string, i: number) => <option key={i} value={i}>{String.fromCharCode(65 + i)} : {h?.slice(0, 30)}</option>)}</select></label>)}
        </div>
        <h3>Aperçu brut (40 premières lignes)</h3>
        <div className="tbl-wrap" style={{ maxHeight: 260 }}><table><tbody>{current?.rows.map((r: string[], i: number) => <tr key={i} className={i === hr ? 'sel' : ''}><td className="muted">{i + 1}</td>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
      </>}
    </div>}
    <div className="row" style={{ marginTop: 12 }}>
      <button className="primary" disabled={!vid || busy} onClick={async () => {
        setBusy(true);
        const r = await run(() => api.post(P('/imports'), { document_version_id: vid, target, ...(target !== 'clauses' && grid?.sheets.length && !(target === 'prix' && grid.descriptif_count > 0) ? { sheet, header_row: hr, map } : {}) }), target === 'clauses' ? 'Clauses repérées (à valider)' : 'Prévisualisation créée');
        setBusy(false); if (r) onClose(target === 'clauses' ? undefined : r.id);
      }}>{busy ? 'Analyse…' : 'Analyser'}</button>
    </div>
  </Modal>;
}

function ImportPreview({ id, onClose }: { id: number; onClose: () => void }) {
  const [b, setB] = useState<any | null>(null); const [filter, setFilter] = useState('a_verifier'); const [edit, setEdit] = useState<any | null>(null);
  const run = useRun();
  const load = () => api.get(P(`/imports/${id}`)).then(setB);
  useEffect(() => { load(); }, [id]);
  if (!b) return null;
  const rows = b.rows.filter((r: any) => filter === 'tous' || r.decision === filter);
  const locked = b.status !== 'previsualisation';
  const setDecision = async (ids: number[], decision: string) => { await run(() => api.post(P(`/imports/${id}/bulk`), { row_ids: ids, decision })); load(); };
  return <Modal title={`Import #${b.id} — ${b.target} — ${b.status}`} onClose={onClose} wide>
    {b.messages.map((m: string, i: number) => <div key={i} className="small muted">• {m}</div>)}
    <div className="row" style={{ margin: '8px 0' }}>
      {['a_verifier', 'accepter', 'ignorer', 'tous'].map(f => <button key={f} className={`small ${filter === f ? 'primary' : ''}`} onClick={() => setFilter(f)}>{f.replace('_', ' ')} ({f === 'tous' ? b.rows.length : b.rows.filter((r: any) => r.decision === f).length})</button>)}
      <span className="grow" />
      {!locked && <><button className="small" onClick={() => setDecision(rows.filter((r: any) => !r.issues.some((i: any) => i.level === 'error')).map((r: any) => r.id), 'accepter')}>Accepter les lignes affichées sans erreur</button>
        <button className="primary" onClick={async () => { const r = await run(() => api.post(P(`/imports/${id}/validate`)), 'Import validé'); if (r) { invalidate('prices'); load(); } }}>Valider l'import</button>
        <button className="danger small" onClick={async () => { if (confirm('Rejeter cet import ?')) { await run(() => api.post(P(`/imports/${id}/reject`)), 'Import rejeté'); load(); } }}>Rejeter</button></>}
    </div>
    <div className="tbl-wrap" style={{ maxHeight: '60vh' }}><table><thead><tr><th>Source</th><th>Lot</th><th>N°</th><th>Désignation</th><th>U</th><th className="num">Qté</th><th className="num">PU</th><th className="num">Montant</th><th className="num">Conf.</th><th>Anomalies</th><th>Décision</th></tr></thead>
      <tbody>{rows.map((r: any) => <tr key={r.id}>
        <td className="small muted" title={r.excerpt}>{r.source_location}</td><td title={r.lot_name ?? ''}>{r.lot_code ?? '—'}</td><td><code>{r.number ?? '—'}</code></td><td className="small">{r.designation}{r.measurement_rules && <div className="muted" title={r.measurement_rules}>Métré : {r.measurement_rules.slice(0, 140)}{r.measurement_rules.length > 140 ? '…' : ''}</div>}</td><td>{r.unit ?? '—'}</td>
        <td className="num">{r.quantity == null ? <span className="muted">{r.quantity_text || 'vide'}</span> : fmtN(r.quantity, 3)}</td><td className="num">{r.unit_price == null ? <span className="muted">{r.unit_price_text || 'absent'}</span> : fmtM(r.unit_price)}</td><td className="num">{fmtM(r.amount)}</td>
        <td className="num">{Math.round(r.confidence * 100)} %</td>
        <td className="small">{r.issues.map((i: any, k: number) => <div key={k}><Badge kind={i.level === 'error' ? 'bad' : i.level === 'warn' ? 'warn' : 'info'}>{i.level}</Badge> {i.message}</div>)}{r.corrected ? <Badge kind="info">corrigée</Badge> : null}</td>
        <td style={{ whiteSpace: 'nowrap' }}>{locked ? <Status v={r.decision} /> : <>
          <select value={r.decision} onChange={e => setDecision([r.id], e.target.value)} aria-label="Décision"><option value="a_verifier">à vérifier</option><option value="accepter">accepter</option><option value="ignorer">ignorer</option></select>
          <button className="small" onClick={() => setEdit(r)}>Corriger</button></>}</td>
      </tr>)}</tbody></table></div>
    {edit && <Modal title={`Corriger la ligne ${edit.source_location}`} onClose={() => setEdit(null)}>
      <p className="small muted">Extrait source : {edit.excerpt}</p>
      <RowEditor row={edit} onSave={async v => { const r = await run(() => api.patch(P(`/imports/${id}/rows/${edit.id}`), v), 'Ligne corrigée'); if (r) { setEdit(null); load(); } }} />
    </Modal>}
  </Modal>;
}
function RowEditor({ row, onSave }: { row: any; onSave: (v: any) => void }) {
  const [v, setV] = useState<any>({ lot_code: row.lot_code, number: row.number, designation: row.designation, unit: row.unit, quantity: row.quantity, unit_price: row.unit_price, amount: row.amount, price_kind: row.price_kind, measurement_rules: row.measurement_rules, decision: 'accepter' });
  return <div className="form">
    {[['lot_code', 'Lot'], ['number', 'N° de prix (texte exact)'], ['unit', 'Unité'], ['quantity', 'Quantité (vide = absente)'], ['unit_price', 'Prix unitaire (vide = absent)'], ['amount', 'Montant']].map(([k, l]) => <label key={k} className="f">{l}<input value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>)}
    <label className="f full">Désignation exacte<textarea value={v.designation ?? ''} onChange={e => setV({ ...v, designation: e.target.value })} /></label>
    <label className="f full">Règles de métré<textarea value={v.measurement_rules ?? ''} onChange={e => setV({ ...v, measurement_rules: e.target.value })} /></label>
    <label className="f">Nature<select value={v.price_kind} onChange={e => setV({ ...v, price_kind: e.target.value })}><option value="unitaire">Unitaire</option><option value="forfait">Forfait</option></select></label>
    <label className="f">Décision<select value={v.decision} onChange={e => setV({ ...v, decision: e.target.value })}><option value="accepter">accepter</option><option value="a_verifier">à vérifier</option><option value="ignorer">ignorer</option></select></label>
    <div className="full"><button className="primary" onClick={() => onSave(v)}>Enregistrer la correction</button></div>
  </div>;
}

function Clauses() {
  const perms = usePerms(); const run = useRun();
  return <ResourceTable resKey="clauses" actions={(c, reload) => c.status === 'a_valider' && perms.actions.validate_params ? <>
    <button className="small" onClick={async () => {
      const apply = c.param_key && confirm(`Valider la clause et ACTIVER le paramètre « ${c.param_key} » = ${c.param_value} ? (Annuler = valider la clause sans activer de paramètre)`);
      if (await run(() => api.post(P(`/clauses/${c.id}/validate`), { apply_param: !!apply }), 'Clause validée')) reload();
    }}>Valider</button>
    <button className="small danger" onClick={async () => { if (await run(() => api.post(P(`/clauses/${c.id}/validate`), { reject: true }), 'Clause rejetée')) reload(); }}>Rejeter</button></> : null} />;
}
function Hierarchy() {
  const run = useRun(); const perms = usePerms(); const [k, setK] = useState(0);
  return <>
    <div className="alert info">La hiérarchie n'est jamais supposée : saisissez-la uniquement si une clause du marché l'établit (référence obligatoire), puis validez-la. Sans hiérarchie validée, toute contradiction entre pièces ouvre un point à arbitrer.</div>
    <ResourceTable resKey="document_hierarchy" reloadKey={k} />
    {perms.actions.validate_price && <button onClick={async () => { if (await run(() => api.post(P('/document_hierarchy/validate')), 'Hiérarchie validée')) setK(k + 1); }}>Valider la hiérarchie saisie</button>}
  </>;
}
