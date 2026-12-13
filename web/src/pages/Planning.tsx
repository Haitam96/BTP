import React, { useMemo, useRef, useState } from 'react';
import { api, P, R } from '../api';
import { usePerms, ResourceTable } from '../resource';
import { Tabs, Modal, Badge, useRun, useApi, Loading, Empty, today, usePersisted } from '../ui';
import { OPTIONS } from '../../../shared/resources';
import { TaskDrawer } from './Preparation';

const DAY = 86400000;
const dn = (s: string) => Math.floor(Date.parse(s + 'T00:00:00Z') / DAY);
const iso = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);

export default function Planning() {
  const [tab, setTab] = useState('gantt');
  return <div>
    <h1>Planning et ordonnancement</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['gantt', 'Gantt'], ['refs', 'Références et révisions'], ['ressources', 'Surcharges de ressources']]} />
    {tab === 'gantt' && <Gantt />}
    {tab === 'refs' && <Baselines />}
    {tab === 'ressources' && <Overloads />}
  </div>;
}

function Gantt() {
  const [k, setK] = useState(0);
  const { data: s, error } = useApi<any>(P('/schedule'), [k]);
  const { data: tasks } = useApi<any[]>(R('tasks'), [k]);
  const { data: deps } = useApi<any[]>(R('dependencies'), [k]);
  const { data: lots } = useApi<any[]>(R('lots'));
  const [view, setView] = useState('global'); const [lot, setLot] = useState('');
  const [mods, setMods] = useState<any[]>([]); const [preview, setPreview] = useState<any | null>(null);
  const [reason, setReason] = useState(''); const [sel, setSel] = useState<any | null>(null);
  const perms = usePerms(); const run = useRun();
  const drag = useRef<{ id: number; mode: 'move' | 'resize'; x0: number; dx: number } | null>(null);
  const [dragDx, setDragDx] = useState<{ id: number; mode: string; dx: number } | null>(null);
  const [collapsed, setCollapsed] = usePersisted<number[]>('gantt:replies', []);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [link, setLink] = useState<{ from: number; x0: number; y0: number; x: number; y: number } | null>(null);
  const [newLink, setNewLink] = useState<{ pred_id: number; succ_id: number; type: string; lag_days: string } | null>(null);
  if (!s || !tasks || !deps) return <Loading error={error} />;
  const sched = preview?.alt ?? s;
  const px = view === '3s' ? 36 : view === '6s' ? 20 : view === 'lot' ? 9 : 6;
  const now = dn(today());
  const parentOf = new Map(tasks.map(t => [t.id, t.parent_id as number | null]));
  const depth = (id: number) => { let d = 0, cur = parentOf.get(id); while (cur && d < 12) { d++; cur = parentOf.get(cur); } return d; };
  const hiddenByFold = (id: number) => { let cur = parentOf.get(id); while (cur) { if (collapsed.includes(cur)) return true; cur = parentOf.get(cur); } return false; };
  // Ordre arborescent : chaque tâche récapitulative précède ses sous-tâches (ordre d'origine conservé entre frères).
  const kids = new Map<number | null, any[]>(); for (const t of tasks) { const k = t.parent_id && parentOf.has(t.parent_id) ? t.parent_id : null; kids.set(k, [...(kids.get(k) ?? []), t]); }
  const ordered: any[] = []; const walk = (k: number | null, guard = 0) => { if (guard > 12) return; for (const t of kids.get(k) ?? []) { ordered.push(t); walk(t.id, guard + 1); } }; walk(null);
  const shown = ordered.filter(t => !lot || String(t.lot_id) === lot).filter(t => !hiddenByFold(t.id)).filter(t => {
    if (view !== '3s' && view !== '6s') return true;
    const r = sched.tasks[t.id]; if (!r?.es) return false;
    const end = now + (view === '3s' ? 21 : 42);
    return dn(r.es) <= end && dn(r.finish) >= now - 7;
  });
  const bl = new Map((s.baseline_tasks ?? []).map((b: any) => [b.task_id, b]));
  const allDates = shown.flatMap(t => [sched.tasks[t.id]?.es, sched.tasks[t.id]?.finish, (bl.get(t.id) as any)?.start, (bl.get(t.id) as any)?.finish, t.actual_start]).filter(Boolean) as string[];
  let from = allDates.length ? Math.min(...allDates.map(dn)) - 3 : now - 7; let to = allDates.length ? Math.max(...allDates.map(dn)) + 7 : now + 30;
  if (view === '3s' || view === '6s') { from = now - 7; to = now + (view === '3s' ? 21 : 42); }
  const W = (to - from) * px, rowH = 26, labelW = 260, H = shown.length * rowH + 30;
  const x = (d: number) => (d - from) * px;
  const idx = new Map(shown.map((t, i) => [t.id, i]));
  const children = new Set(tasks.filter(t => t.parent_id).map(t => t.parent_id));

  const doPreview = async (m: any[]) => {
    const r = await run(() => api.post(P('/schedule/preview'), { modifications: m }));
    if (r) { const alt: any = { tasks: { ...s.tasks } }; for (const mv of r.moved) alt.tasks[mv.id] = { ...s.tasks[mv.id], es: mv.to_start, finish: mv.to_finish, critical: mv.critical_after }; setPreview({ ...r, alt }); }
  };
  const svgPoint = (e: React.MouseEvent) => { const r = svgRef.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const endLink = (e: React.MouseEvent) => {
    const l = link; setLink(null); if (!l) return;
    const row = Math.floor((svgPoint(e).y - 30) / rowH); const target = shown[row];
    if (!target || target.id === l.from || children.has(target.id)) return;
    setNewLink({ pred_id: l.from, succ_id: target.id, type: 'FD', lag_days: '0' });
  };
  const addLink = () => {
    const nl = newLink!; const lag = Number(nl.lag_days);
    if (!Number.isInteger(lag)) { alert('Décalage : nombre entier de jours ouvrés (négatif = chevauchement).'); return; }
    if (deps.some(d => d.pred_id === nl.pred_id && d.succ_id === nl.succ_id) || mods.some(m => m.add_dependency?.pred_id === nl.pred_id && m.add_dependency?.succ_id === nl.succ_id)) { alert('Ce lien existe déjà.'); return; }
    const next = [...mods, { add_dependency: { pred_id: nl.pred_id, succ_id: nl.succ_id, type: nl.type, lag_days: lag } }];
    setNewLink(null); setMods(next); doPreview(next);
  };
  const onUp = (e: React.MouseEvent) => {
    if (link) { endLink(e); return; }
    const d = drag.current; drag.current = null; setDragDx(null);
    if (!d) return;
    const days = Math.round(d.dx / px); if (!days) return;
    const t = tasks.find(x => x.id === d.id)!; const r = s.tasks[t.id];
    const m = d.mode === 'move' ? { task_id: t.id, constraint_type: 'debut_au_plus_tot', constraint_date: iso(dn(r.es) + days) } : { task_id: t.id, duration_days: Math.max(0, (t.duration_days ?? 0) + days) };
    const next = [...mods.filter(x => !(x.task_id === t.id && (('duration_days' in x) === ('duration_days' in m)))), m];
    setMods(next); doPreview(next);
  };
  const apply = async () => {
    const r = await run(() => api.post(P('/schedule/apply'), { modifications: mods, reason }), 'Révision enregistrée (référence inchangée)');
    if (r) { setMods([]); setPreview(null); setReason(''); setK(k + 1); }
  };
  const ticks: number[] = []; for (let d = from; d <= to; d++) { const wd = (d + 3) % 7; if (px >= 20 || wd === 0) ticks.push(d); }

  return <div>
    <div className="row" style={{ marginBottom: 8 }}>
      <select value={view} onChange={e => setView(e.target.value)} aria-label="Vue"><option value="global">Vue globale</option><option value="lot">Vue par lot</option><option value="3s">Vue opérationnelle 3 semaines</option><option value="6s">Vue opérationnelle 6 semaines</option></select>
      <select value={lot} onChange={e => setLot(e.target.value)} aria-label="Lot"><option value="">Tous les lots</option>{lots?.map(l => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}</select>
      <span className="grow" />
      {perms.write.tasks && <button onClick={async () => { if (await run(() => api.post(P('/schedule/recalculate')), 'Planning courant recalculé')) setK(k + 1); }}>Recalculer le planning courant</button>}
      <a className="btn" href={P('/exports/schedule.xlsx')}>Export Excel</a>
    </div>
    <div className="small muted">Fin calculée : <b>{s.project_finish ?? 'non calculable'}</b> — délai contractuel : {s.deadline ?? 'non renseigné'} — référence : {s.baseline?.name ?? 'aucune approuvée'} — {s.method}</div>
    {s.errors.map((e: any, i: number) => <div key={i} className="alert bad">{e.message}</div>)}
    {s.warnings.slice(0, 6).map((e: any, i: number) => <div key={i} className="alert warn small">{e.message}</div>)}
    {s.overloads?.length > 0 && <div className="alert warn small">{s.overloads.length} jour(s)-ressource en surcharge. {s.overload_note}</div>}
    <div className="small muted" style={{ margin: '4px 0' }}>Légende : barre = planning courant (rouge = critique), trait gris = référence approuvée, trait vert = réalisé, pointillés = lien proposé. Glisser une barre = contrainte « début au plus tôt » ; tirer l'extrémité droite = durée ; tirer le rond ● vers une autre tâche = nouveau lien. ▸/▾ replie ou déplie une tâche récapitulative. L'impact est calculé avant tout enregistrement.</div>
    {collapsed.length > 0 && <div className="small"><button className="small" onClick={() => setCollapsed([])}>Tout déplier ({collapsed.length} repliée(s))</button></div>}
    {!shown.length ? <Empty>Aucune tâche à afficher pour cette vue.</Empty> :
      <div className="gantt" onMouseMove={e => { if (link) { const p = svgPoint(e); setLink({ ...link, x: p.x, y: p.y }); return; } if (drag.current) { drag.current.dx = e.clientX - drag.current.x0; setDragDx({ id: drag.current.id, mode: drag.current.mode, dx: drag.current.dx }); } }} onMouseUp={onUp} onMouseLeave={e => { if (link) setLink(null); else onUp(e); }}>
        <svg ref={svgRef} width={labelW + W} height={H} style={{ display: 'block', userSelect: 'none' }}>
          {ticks.map(d => <g key={d}><line x1={labelW + x(d)} x2={labelW + x(d)} y1={20} y2={H} stroke="var(--border)" strokeWidth={0.5} />
            <text x={labelW + x(d) + 2} y={13}>{px >= 20 ? iso(d).slice(8) : iso(d).slice(5)}</text></g>)}
          <line x1={labelW + x(now)} x2={labelW + x(now)} y1={16} y2={H} stroke="var(--series-2)" strokeWidth={1.5} />
          {deps.filter(d => idx.has(d.pred_id) && idx.has(d.succ_id)).map(d => {
            const a = sched.tasks[d.pred_id], b = sched.tasks[d.succ_id]; if (!a?.es || !b?.es) return null;
            const x1 = labelW + x(d.type === 'DD' || d.type === 'DF' ? dn(a.es) : dn(a.finish) + 1), y1 = 30 + idx.get(d.pred_id)! * rowH + 8;
            const x2 = labelW + x(d.type === 'FF' || d.type === 'DF' ? dn(b.finish) + 1 : dn(b.es)), y2 = 30 + idx.get(d.succ_id)! * rowH + 8;
            return <path key={d.id} d={`M${x1},${y1} H${x1 + 6} V${y2} H${x2}`} fill="none" stroke="var(--muted)" strokeWidth={1} markerEnd="url(#arr)" opacity={0.6} />;
          })}
          {mods.filter(m => m.add_dependency && idx.has(m.add_dependency.pred_id) && idx.has(m.add_dependency.succ_id)).map((m, i) => {
            const d = m.add_dependency; const a = sched.tasks[d.pred_id], b = sched.tasks[d.succ_id]; if (!a?.es || !b?.es) return null;
            const x1 = labelW + x(d.type === 'DD' || d.type === 'DF' ? dn(a.es) : dn(a.finish) + 1), y1 = 30 + idx.get(d.pred_id)! * rowH + 8;
            const x2 = labelW + x(d.type === 'FF' || d.type === 'DF' ? dn(b.finish) + 1 : dn(b.es)), y2 = 30 + idx.get(d.succ_id)! * rowH + 8;
            return <path key={`n${i}`} d={`M${x1},${y1} H${x1 + 6} V${y2} H${x2}`} fill="none" stroke="var(--series-2)" strokeWidth={1.5} strokeDasharray="4 3" markerEnd="url(#arr)" />;
          })}
          {link && <line x1={link.x0} y1={link.y0} x2={link.x} y2={link.y} stroke="var(--series-2)" strokeWidth={1.5} strokeDasharray="4 3" />}
          <defs><marker id="arr" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="var(--muted)" /></marker></defs>
          {shown.map((t, i) => {
            const r = sched.tasks[t.id]; const y = 30 + i * rowH; const b: any = bl.get(t.id);
            const dd = dragDx?.id === t.id ? dragDx : null;
            const summary = children.has(t.id);
            return <g key={t.id}>
              {summary && <text x={4 + depth(t.id) * 10} y={y + 12} style={{ cursor: 'pointer' }} role="button" aria-label={collapsed.includes(t.id) ? 'Déplier' : 'Replier'}
                onClick={() => setCollapsed(collapsed.includes(t.id) ? collapsed.filter(c => c !== t.id) : [...collapsed, t.id])}>{collapsed.includes(t.id) ? '▸' : '▾'}</text>}
              <text x={16 + depth(t.id) * 10} y={y + 12} style={{ fontWeight: summary ? 700 : 400, cursor: 'pointer' }} onClick={() => setSel(t)}>{(t.wbs ? t.wbs + ' ' : '') + t.name.slice(0, Math.max(12, 32 - depth(t.id) * 2))}{r?.calculable === false ? ' ⚠' : ''}</text>
              {b?.start && b?.finish && <rect x={labelW + x(dn(b.start))} y={y + 17} width={Math.max(2, (dn(b.finish) - dn(b.start) + 1) * px)} height={3} fill="var(--muted)" opacity={0.6} />}
              {r?.es && (t.duration_days === 0 && !summary ? <path d={`M${labelW + x(dn(r.es))},${y + 2} l6,6 l-6,6 l-6,-6 z`} fill={r.critical ? 'var(--bad)' : 'var(--series-7)'} /> :
                <g style={{ cursor: perms.actions.revise_schedule && !summary ? 'grab' : 'default' }}>
                  <rect x={labelW + x(dn(r.es)) + (dd?.mode === 'move' ? dd.dx : 0)} y={y + 3} rx={3} height={12}
                    width={Math.max(3, (dn(r.finish) - dn(r.es) + 1) * px + (dd?.mode === 'resize' ? dd.dx : 0))}
                    fill={summary ? 'var(--text-2)' : t.out_of_scope ? 'var(--series-4)' : 'var(--series-1)'} opacity={summary ? 0.5 : 0.85}
                    stroke={r.critical ? 'var(--bad)' : 'none'} strokeWidth={2}
                    onMouseDown={e => { if (perms.actions.revise_schedule && !summary && !t.actual_start) { drag.current = { id: t.id, mode: 'move', x0: e.clientX, dx: 0 }; } }}>
                    <title>{`${t.name}\nDébut ${r.es} — fin ${r.finish}\nAu plus tard ${r.ls ?? '—'} — marge ${r.total_float ?? '—'} j${r.critical ? ' — CRITIQUE' : ''}`}</title></rect>
                  {!summary && perms.actions.revise_schedule && !t.actual_finish && <rect x={labelW + x(dn(r.finish) + 1) - 4 + (dd?.dx ?? 0) * (dd?.mode === 'resize' ? 1 : 0)} y={y + 3} width={6} height={12} fill="transparent" style={{ cursor: 'ew-resize' }}
                    onMouseDown={e => { e.stopPropagation(); drag.current = { id: t.id, mode: 'resize', x0: e.clientX, dx: 0 }; }} />}
                  {!summary && perms.actions.revise_schedule && <circle cx={labelW + x(dn(r.finish) + 1) + 6} cy={y + 9} r={4} fill="var(--surface)" stroke="var(--series-2)" strokeWidth={1.5} style={{ cursor: 'crosshair' }}
                    onMouseDown={e => { e.stopPropagation(); const p = svgPoint(e); setLink({ from: t.id, x0: p.x, y0: p.y, x: p.x, y: p.y }); }}><title>Tirer vers une autre tâche pour créer un lien</title></circle>}
                </g>)}
              {t.actual_start && <rect x={labelW + x(dn(t.actual_start))} y={y + 15} height={3} width={Math.max(2, ((t.actual_finish ? dn(t.actual_finish) : now) - dn(t.actual_start) + 1) * px)} fill="var(--good)" />}
              {!r?.calculable && <text x={labelW + 4} y={y + 12} fill="var(--warn)">{r?.reason ?? 'non calculable'}</text>}
            </g>;
          })}
        </svg>
      </div>}
    {preview && <div className="card" style={{ marginTop: 10 }}>
      <h3>Impact avant enregistrement</h3>
      <p>Fin : {preview.finish_before ?? '—'} → <b>{preview.finish_after ?? '—'}</b> ({preview.finish_delta_calendar_days == null ? '—' : `${preview.finish_delta_calendar_days > 0 ? '+' : ''}${preview.finish_delta_calendar_days} j calendaires`}) — {preview.moved.length} tâche(s) déplacée(s).</p>
      {preview.errors?.map((e: any, i: number) => <div key={i} className="alert bad">{e.message}</div>)}
      <div className="tbl-wrap" style={{ maxHeight: 200 }}><table><thead><tr><th>Tâche</th><th>Début</th><th>Fin</th><th>Critique</th></tr></thead><tbody>{preview.moved.map((m: any) => <tr key={m.id}><td>{m.name}</td><td>{m.from_start} → {m.to_start}</td><td>{m.from_finish} → {m.to_finish}</td><td>{m.critical_after ? <Badge kind="bad">oui</Badge> : 'non'}</td></tr>)}</tbody></table></div>
      <div className="row" style={{ marginTop: 8 }}><input placeholder="Motif de la révision (obligatoire)" value={reason} onChange={e => setReason(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
        <button className="primary" disabled={reason.length < 5} onClick={apply}>Enregistrer la révision</button><button onClick={() => { setMods([]); setPreview(null); }}>Annuler</button></div>
      <p className="small muted">La référence approuvée n'est jamais modifiée par une révision.</p>
    </div>}
    {sel && <TaskDrawer task={sel} onClose={() => { setSel(null); setK(k + 1); }} />}
    {newLink && <Modal title="Nouveau lien" onClose={() => setNewLink(null)}>
      <p>{tasks.find(t => t.id === newLink.pred_id)?.name} → {tasks.find(t => t.id === newLink.succ_id)?.name}</p>
      <div className="form">
        <label className="f">Type de lien<select value={newLink.type} onChange={e => setNewLink({ ...newLink, type: e.target.value })}>{Object.entries(OPTIONS.depType).map(([k2, l]) => <option key={k2} value={k2}>{k2} — {l}</option>)}</select></label>
        <label className="f">Décalage (jours ouvrés, négatif = chevauchement)<input inputMode="numeric" value={newLink.lag_days} onChange={e => setNewLink({ ...newLink, lag_days: e.target.value })} /></label>
      </div>
      <div className="row" style={{ marginTop: 10 }}><button className="primary" onClick={addLink}>Voir l'impact</button><button onClick={() => setNewLink(null)}>Annuler</button></div>
      <p className="small muted">Le lien n'est enregistré qu'avec la révision, après lecture de l'impact et saisie d'un motif.</p>
    </Modal>}
  </div>;
}

function Baselines() {
  const run = useRun(); const perms = usePerms(); const [k, setK] = useState(0); const [name, setName] = useState('');
  const { data: revs } = useApi<any[]>(P('/schedule/revisions'), [k]);
  return <div>
    {perms.write.baselines && <div className="row card"><input placeholder="Nom de la nouvelle référence" value={name} onChange={e => setName(e.target.value)} /><button onClick={async () => { if (await run(() => api.post(P('/baselines'), { name }), 'Référence créée (brouillon)')) { setName(''); setK(k + 1); } }} disabled={!name}>Figer le planning courant comme référence (brouillon)</button></div>}
    <ResourceTable resKey="baselines" reloadKey={k} actions={(b, reload) => b.status === 'brouillon' && perms.actions.approve_baseline ? <button className="small" onClick={async () => { const ref = prompt('Référence d\'approbation (visa du planning…)'); if (ref && await run(() => api.post(P(`/baselines/${b.id}/approve`), { approval_reference: ref }), 'Référence approuvée')) reload(); }}>Approuver</button> : null} />
    <div className="card"><h3>Révisions du planning courant</h3>
      {!revs?.length ? <Empty>Aucune révision</Empty> : <div className="tbl-wrap"><table><thead><tr><th>Date</th><th>Par</th><th>Motif</th><th>Fin avant → après</th><th>Modifications</th></tr></thead>
        <tbody>{revs.map(r => { const i = JSON.parse(r.impact || '{}'); return <tr key={r.id}><td>{r.created_at}</td><td>{r.user_name}</td><td>{r.reason}</td><td>{i.finish_before} → {i.finish_after}</td><td className="small"><code>{r.changes}</code></td></tr>; })}</tbody></table></div>}
    </div>
  </div>;
}

function Overloads() {
  const { data: s } = useApi<any>(P('/schedule'));
  const groups = useMemo(() => { const m = new Map<string, any[]>(); for (const o of s?.overloads ?? []) m.set(o.name, [...(m.get(o.name) ?? []), o]); return [...m]; }, [s]);
  if (!s) return <Loading />;
  return <div className="card"><p className="small">{s.overload_note}</p>
    {!groups.length ? <Empty>Aucune surcharge détectée avec les affectations déclarées.</Empty> : groups.map(([name, list]) => <div key={name}><h3>{name} — {list.length} jour(s)</h3>
      <div className="small">{list.map((o: any) => `${o.date} (charge ${o.load}/${o.capacity})`).join(' ; ')}</div></div>)}</div>;
}
