// Ordonnancement par la méthode du chemin critique (CPM) sur le réseau logique.
// Aucun nivellement des ressources : les surcharges sont signalées séparément.
import { WorkCalendar, toDay, toIso } from './calendar.js';

export type DepType = 'FD' | 'DD' | 'FF' | 'DF';
export interface SchedTask {
  id: number; name: string; parent_id?: number | null; duration_days: number | null;
  calendar_id?: number | null; constraint_type?: string | null; constraint_date?: string | null;
  actual_start?: string | null; actual_finish?: string | null;
}
export interface SchedDep { id?: number; pred_id: number; succ_id: number; type: DepType; lag_days: number }
export interface SchedResult {
  tasks: Record<number, {
    es: string | null; ef: string | null; finish: string | null; ls: string | null; lf: string | null;
    total_float: number | null; critical: boolean; calculable: boolean; reason?: string; summary?: boolean;
  }>;
  project_start: string; project_finish: string | null; critical_ids: number[];
  errors: { type: string; message: string; task_ids?: number[]; dependency_id?: number }[];
  warnings: { type: string; message: string; task_ids?: number[] }[];
  method: string;
}

export function findCycle(edges: [number, number][]): number[] | null {
  const adj = new Map<number, number[]>();
  for (const [a, b] of edges) { if (!adj.has(a)) adj.set(a, []); adj.get(a)!.push(b); }
  const color = new Map<number, number>(); const stack: number[] = [];
  let found: number[] | null = null;
  const dfs = (u: number): boolean => {
    color.set(u, 1); stack.push(u);
    for (const v of adj.get(u) ?? []) {
      const c = color.get(v) ?? 0;
      if (c === 1) { found = stack.slice(stack.indexOf(v)).concat(v); return true; }
      if (c === 0 && dfs(v)) return true;
    }
    stack.pop(); color.set(u, 2); return false;
  };
  for (const u of adj.keys()) if ((color.get(u) ?? 0) === 0 && dfs(u)) break;
  return found;
}

export function computeSchedule(opts: {
  tasks: SchedTask[]; deps: SchedDep[]; projectStart: string; projectCal: WorkCalendar;
  calendars: Map<number, WorkCalendar>; deadline?: string | null; statusDate?: string | null;
}): SchedResult {
  const { tasks, deps, projectCal, calendars } = opts;
  const errors: SchedResult['errors'] = []; const warnings: SchedResult['warnings'] = [];
  const byId = new Map(tasks.map(t => [t.id, t]));
  const hasChildren = new Set(tasks.filter(t => t.parent_id).map(t => t.parent_id!));
  const leaf = tasks.filter(t => !hasChildren.has(t.id));
  const calOf = (t: SchedTask) => (t.calendar_id && calendars.get(t.calendar_id)) || projectCal;

  const validDeps: SchedDep[] = [];
  for (const d of deps) {
    if (!byId.has(d.pred_id) || !byId.has(d.succ_id)) continue;
    if (hasChildren.has(d.pred_id) || hasChildren.has(d.succ_id)) {
      errors.push({ type: 'dependance_impossible', message: `Dépendance sur une tâche récapitulative ignorée (${byId.get(d.pred_id)!.name} → ${byId.get(d.succ_id)!.name}) : liez les sous-tâches.`, task_ids: [d.pred_id, d.succ_id], dependency_id: d.id });
      continue;
    }
    if (d.pred_id === d.succ_id) { errors.push({ type: 'dependance_impossible', message: 'Dépendance d\'une tâche sur elle-même', task_ids: [d.pred_id], dependency_id: d.id }); continue; }
    validDeps.push(d);
  }
  const cycle = findCycle(validDeps.map(d => [d.pred_id, d.succ_id]));
  const result: SchedResult = { tasks: {}, project_start: opts.projectStart, project_finish: null, critical_ids: [], errors, warnings,
    method: 'CPM, liens FD/DD/FF/DF avec décalages en jours ouvrés du calendrier projet ; durées en jours ouvrés du calendrier de chaque tâche ; sans nivellement des ressources.' };
  if (cycle) {
    errors.push({ type: 'cycle', message: `Cycle de dépendances : ${cycle.map(id => byId.get(id)?.name ?? id).join(' → ')}`, task_ids: cycle });
    for (const t of tasks) result.tasks[t.id] = { es: null, ef: null, finish: null, ls: null, lf: null, total_float: null, critical: false, calculable: false, reason: 'Réseau cyclique' };
    return result;
  }

  // Ordre topologique (Kahn)
  const preds = new Map<number, SchedDep[]>(); const succs = new Map<number, SchedDep[]>();
  for (const t of leaf) { preds.set(t.id, []); succs.set(t.id, []); }
  for (const d of validDeps) { preds.get(d.succ_id)!.push(d); succs.get(d.pred_id)!.push(d); }
  const indeg = new Map(leaf.map(t => [t.id, preds.get(t.id)!.length]));
  const queue = leaf.filter(t => indeg.get(t.id) === 0).map(t => t.id); const order: number[] = [];
  while (queue.length) { const u = queue.shift()!; order.push(u); for (const d of succs.get(u)!) { indeg.set(d.succ_id, indeg.get(d.succ_id)! - 1); if (indeg.get(d.succ_id) === 0) queue.push(d.succ_id); } }

  const start0 = projectCal.snapFwd(toDay(opts.projectStart));
  const statusDay = opts.statusDate ? toDay(opts.statusDate) : null;
  const ES = new Map<number, number>(), EF = new Map<number, number>();
  const bad = new Map<number, string>();

  for (const id of order) {
    const t = byId.get(id)!; const cal = calOf(t);
    const reasonPred = preds.get(id)!.map(d => bad.get(d.pred_id)).find(Boolean);
    if (t.duration_days == null && !(t.actual_start && t.actual_finish)) { bad.set(id, 'Durée non renseignée'); continue; }
    if (reasonPred) { bad.set(id, `Prédécesseur non calculable (${reasonPred})`); continue; }
    const d = t.duration_days ?? 0;
    if (t.actual_start) {
      const s = toDay(t.actual_start);
      ES.set(id, s);
      EF.set(id, t.actual_finish ? toDay(t.actual_finish) + 1 : Math.max(cal.addWork(cal.snapFwd(s), d), statusDay != null ? cal.snapFwd(statusDay) : 0));
      continue;
    }
    let es = start0;
    if (statusDay != null) es = Math.max(es, statusDay);
    for (const dep of preds.get(id)!) {
      const p = { es: ES.get(dep.pred_id)!, ef: EF.get(dep.pred_id)! };
      if (dep.type === 'FD') es = Math.max(es, projectCal.shift(p.ef, dep.lag_days));
      else if (dep.type === 'DD') es = Math.max(es, projectCal.shift(p.es, dep.lag_days));
      else if (dep.type === 'FF') es = Math.max(es, cal.subWork(projectCal.shift(p.ef, dep.lag_days), d));
      else if (dep.type === 'DF') es = Math.max(es, cal.subWork(projectCal.shift(p.es, dep.lag_days), d));
    }
    if (t.constraint_date && (t.constraint_type === 'debut_au_plus_tot')) es = Math.max(es, toDay(t.constraint_date));
    if (t.constraint_date && t.constraint_type === 'debut_impose') {
      const imposed = toDay(t.constraint_date);
      if (imposed < es) warnings.push({ type: 'contrainte', message: `« ${t.name} » : début imposé ${t.constraint_date} antérieur à la date permise par la logique (${toIso(es)})`, task_ids: [id] });
      es = imposed;
    }
    es = cal.snapFwd(es);
    ES.set(id, es); EF.set(id, cal.addWork(es, d));
  }

  const calculable = order.filter(id => ES.has(id));
  let finish = calculable.length ? Math.max(...calculable.map(id => EF.get(id)!)) : null;
  let endBound = finish;
  if (opts.deadline && finish != null) {
    const dl = toDay(opts.deadline) + 1;
    if (finish > dl) warnings.push({ type: 'delai', message: `Fin calculée ${toIso(projectCal.lastWorkDay(start0, finish))} postérieure au délai contractuel ${opts.deadline}` });
    // Le chemin critique se calcule sur la fin calculée ; un délai contractuel plus court produit des marges négatives.
    endBound = Math.min(finish, dl);
  }
  const LS = new Map<number, number>(), LF = new Map<number, number>();
  for (const id of [...order].reverse()) {
    if (!ES.has(id)) continue;
    const t = byId.get(id)!; const cal = calOf(t); const d = t.duration_days ?? 0;
    let lf = endBound!;
    for (const dep of succs.get(id)!) {
      if (!LS.has(dep.succ_id)) continue;
      const s = { ls: LS.get(dep.succ_id)!, lf: LF.get(dep.succ_id)! };
      if (dep.type === 'FD') lf = Math.min(lf, projectCal.shift(s.ls, -dep.lag_days));
      else if (dep.type === 'DD') lf = Math.min(lf, cal.addWork(cal.snapFwd(projectCal.shift(s.ls, -dep.lag_days)), d));
      else if (dep.type === 'FF') lf = Math.min(lf, projectCal.shift(s.lf, -dep.lag_days));
      else if (dep.type === 'DF') lf = Math.min(lf, cal.addWork(cal.snapFwd(projectCal.shift(s.lf, -dep.lag_days)), d));
    }
    if (t.constraint_date && t.constraint_type === 'fin_au_plus_tard') lf = Math.min(lf, toDay(t.constraint_date) + 1);
    if (d > 0) { while (!cal.isWork(lf - 1)) lf--; } else lf = cal.snapBack(lf);
    LF.set(id, lf); LS.set(id, cal.subWork(lf, d));
  }

  for (const t of leaf) {
    const id = t.id;
    if (!ES.has(id)) { result.tasks[id] = { es: null, ef: null, finish: null, ls: null, lf: null, total_float: null, critical: false, calculable: false, reason: bad.get(id) ?? 'Non calculable' }; continue; }
    const cal = calOf(t); const es = ES.get(id)!, ef = EF.get(id)!, ls = LS.get(id)!, lf = LF.get(id)!;
    const done = !!t.actual_finish;
    const tf = done ? null : cal.countWork(es, ls);
    if (tf != null && tf < 0) warnings.push({ type: 'marge_negative', message: `« ${t.name} » : marge totale négative (${tf} j)`, task_ids: [id] });
    result.tasks[id] = { es: toIso(es), ef: toIso(ef), finish: toIso(cal.lastWorkDay(es, ef)), ls: toIso(ls), lf: toIso(lf), total_float: tf, critical: tf != null && tf <= 0, calculable: true };
    if (tf != null && tf <= 0) result.critical_ids.push(id);
  }
  for (const id of bad.keys()) if (bad.get(id) === 'Durée non renseignée') warnings.push({ type: 'duree_manquante', message: `« ${byId.get(id)!.name} » : durée manquante, dates non calculables`, task_ids: [id] });

  // Récapitulatives : enveloppe des sous-tâches
  const childrenOf = (pid: number): number[] => tasks.filter(t => t.parent_id === pid).flatMap(c => hasChildren.has(c.id) ? childrenOf(c.id) : [c.id]);
  for (const sid of hasChildren) {
    const ch = childrenOf(sid).map(c => result.tasks[c]).filter(r => r?.calculable);
    const all = childrenOf(sid).length;
    result.tasks[sid] = ch.length && ch.length === all
      ? { es: ch.map(c => c.es!).sort()[0], ef: ch.map(c => c.ef!).sort().slice(-1)[0], finish: ch.map(c => c.finish!).sort().slice(-1)[0], ls: null, lf: null, total_float: null, critical: ch.some(c => c.critical), calculable: true, summary: true }
      : { es: null, ef: null, finish: null, ls: null, lf: null, total_float: null, critical: false, calculable: false, summary: true, reason: 'Sous-tâches non toutes calculables' };
  }
  result.project_finish = finish != null ? toIso(projectCal.lastWorkDay(start0, finish)) : null;
  return result;
}

/** Surcharges de ressources sur le planning calculé (aucun nivellement automatique). */
export function resourceOverloads(
  sched: SchedResult, assignments: { task_id: number; resource_type: string; resource_id: number; units: number }[],
  capacities: Map<string, { name: string; capacity: number }>, cal: WorkCalendar,
) {
  const load = new Map<string, Map<number, { units: number; tasks: number[] }>>();
  for (const a of assignments) {
    const r = sched.tasks[a.task_id]; if (!r?.calculable || r.summary) continue;
    const key = `${a.resource_type}:${a.resource_id}`;
    if (!load.has(key)) load.set(key, new Map());
    for (let d = toDay(r.es!); d < toDay(r.ef!); d++) {
      if (!cal.isWork(d)) continue;
      const m = load.get(key)!; const cur = m.get(d) ?? { units: 0, tasks: [] };
      cur.units += a.units; cur.tasks.push(a.task_id); m.set(d, cur);
    }
  }
  const out: { resource: string; name: string; date: string; load: number; capacity: number; task_ids: number[] }[] = [];
  for (const [key, m] of load) {
    const cap = capacities.get(key) ?? { name: key, capacity: 1 };
    for (const [d, v] of [...m].sort((a, b) => a[0] - b[0])) if (v.units > cap.capacity + 1e-9) out.push({ resource: key, name: cap.name, date: toIso(d), load: v.units, capacity: cap.capacity, task_ids: v.tasks });
  }
  return out;
}
