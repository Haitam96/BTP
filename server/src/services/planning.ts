import type { DB } from '../lib/db.js';
import { WorkCalendar, toDay, toIso } from '../domain/calendar.js';
import { computeSchedule, resourceOverloads, type SchedResult, type SchedTask, type SchedDep } from '../domain/schedule.js';
import { planPrerequisites, prereqSatisfied, type Prereq } from '../domain/preparation.js';

export function project(db: DB, pid: number) {
  return db.prepare('SELECT * FROM projects WHERE id=?').get(pid) as any;
}

export function loadCalendars(db: DB, pid: number) {
  const p = project(db, pid);
  const cals = db.prepare('SELECT * FROM calendars WHERE project_id=?').all(pid) as any[];
  const map = new Map<number, WorkCalendar>();
  for (const c of cals) {
    const exc = db.prepare('SELECT date,is_working FROM calendar_exceptions WHERE calendar_id=?').all(c.id) as any[];
    map.set(c.id, new WorkCalendar({ workdays: c.workdays, exceptions: exc }));
  }
  const projectCal = (p.default_calendar_id && map.get(p.default_calendar_id)) || map.get(cals[0]?.id) || null;
  return { projectCal, calendars: map, calendarRows: cals };
}

export function contractDeadline(db: DB, pid: number, cal: WorkCalendar | null): string | null {
  const p = project(db, pid);
  if (p.contract_end_date) return p.contract_end_date;
  if (!p.start_date || !p.contract_duration_days || !p.contract_duration_basis) return null;
  const approvedDelay = (db.prepare(`SELECT coalesce(sum(approved_delay_days),0) d FROM changes WHERE project_id=? AND status='approuve'`).get(pid) as any).d;
  const n = p.contract_duration_days + approvedDelay;
  if (p.contract_duration_basis === 'calendaires') return toIso(toDay(p.start_date) + n - 1);
  if (!cal) return null;
  const s = cal.snapFwd(toDay(p.start_date));
  return toIso(cal.lastWorkDay(s, cal.addWork(s, n)));
}

export interface Modification { task_id?: number; duration_days?: number; constraint_type?: string | null; constraint_date?: string | null; dependency_id?: number; lag_days?: number; remove_dependency?: boolean; add_dependency?: { pred_id: number; succ_id: number; type: string; lag_days: number } }

export function runSchedule(db: DB, pid: number, mods: Modification[] = [], opts: { statusDate?: string | null } = {}): SchedResult & { deadline: string | null } {
  const p = project(db, pid);
  const { projectCal, calendars } = loadCalendars(db, pid);
  const empty = (msg: string): any => ({ tasks: {}, project_start: p.start_date, project_finish: null, critical_ids: [], errors: [{ type: 'parametre', message: msg }], warnings: [], method: '', deadline: null });
  if (!p.start_date) return empty('Date de démarrage (ordre de service) non renseignée : planning non calculable.');
  if (!projectCal) return empty('Aucun calendrier défini pour le projet : planning non calculable.');
  const tasks = (db.prepare('SELECT id,name,parent_id,duration_days,calendar_id,constraint_type,constraint_date,actual_start,actual_finish FROM tasks WHERE project_id=?').all(pid) as SchedTask[]).map(t => ({ ...t }));
  let deps = (db.prepare('SELECT id,pred_id,succ_id,type,lag_days FROM dependencies WHERE project_id=?').all(pid) as SchedDep[]).map(d => ({ ...d }));
  for (const m of mods) {
    if (m.task_id) {
      const t = tasks.find(x => x.id === m.task_id); if (!t) continue;
      if (m.duration_days !== undefined) t.duration_days = m.duration_days;
      if (m.constraint_type !== undefined) { t.constraint_type = m.constraint_type; t.constraint_date = m.constraint_date ?? null; }
    }
    if (m.dependency_id) {
      if (m.remove_dependency) deps = deps.filter(d => d.id !== m.dependency_id);
      else { const d = deps.find(x => x.id === m.dependency_id); if (d && m.lag_days !== undefined) d.lag_days = m.lag_days; }
    }
    if (m.add_dependency) deps.push({ ...m.add_dependency, type: m.add_dependency.type as any });
  }
  const deadline = contractDeadline(db, pid, projectCal);
  const res = computeSchedule({ tasks, deps, projectStart: p.start_date, projectCal, calendars, deadline, statusDate: opts.statusDate });
  return { ...res, deadline };
}

/** Enregistre le planning courant (jamais la référence). */
export function persistCurrentSchedule(db: DB, pid: number, res: SchedResult) {
  const up = db.prepare(`UPDATE tasks SET planned_start=?, planned_finish=?, status=CASE WHEN status='a_planifier' AND ? IS NOT NULL THEN 'planifie' ELSE status END WHERE id=? AND project_id=?`);
  for (const [id, r] of Object.entries(res.tasks)) up.run(r.es, r.finish, r.es, Number(id), pid);
}

export function overloads(db: DB, pid: number, res: SchedResult) {
  const { projectCal } = loadCalendars(db, pid);
  if (!projectCal) return [];
  const asg = db.prepare('SELECT ra.* FROM resource_assignments ra JOIN tasks t ON t.id=ra.task_id WHERE t.project_id=?').all(pid) as any[];
  const caps = new Map<string, { name: string; capacity: number }>();
  for (const t of db.prepare('SELECT id,name,capacity FROM teams WHERE project_id=?').all(pid) as any[]) caps.set(`equipe:${t.id}`, { name: `Équipe ${t.name}`, capacity: t.capacity });
  for (const e of db.prepare('SELECT id,name,capacity FROM equipment WHERE project_id=?').all(pid) as any[]) caps.set(`materiel:${e.id}`, { name: e.name, capacity: e.capacity });
  return resourceOverloads(res, asg, caps, projectCal);
}

export function openConditions(db: DB, prereqId: number): number {
  return (db.prepare(`SELECT count(*) n FROM prerequisite_conditions WHERE prerequisite_id=? AND status='ouverte'`).get(prereqId) as any).n;
}

/** Contrôle « prêt à démarrer » : prérequis applicables + preuves, points d'arrêt, travaux préalables. */
export function readiness(db: DB, taskId: number) {
  const task = db.prepare('SELECT * FROM tasks WHERE id=?').get(taskId) as any;
  const missing: { kind: string; id?: number; label: string }[] = [];
  for (const p of db.prepare('SELECT * FROM prerequisites WHERE task_id=? AND required=1').all(taskId) as Prereq[]) {
    const s = prereqSatisfied(p, openConditions(db, p.id));
    if (!s.ok) missing.push({ kind: 'prerequis', id: p.id, label: `${p.title} : ${s.why}` });
  }
  for (const c of db.prepare(`SELECT * FROM control_points WHERE blocks_task_id=? AND status NOT IN ('conforme','leve')`).all(taskId) as any[])
    missing.push({ kind: 'point_arret', id: c.id, label: `Point de contrôle non levé : ${c.title}` });
  for (const d of db.prepare('SELECT d.*, t.name, t.actual_start, t.actual_finish FROM dependencies d JOIN tasks t ON t.id=d.pred_id WHERE d.succ_id=?').all(taskId) as any[]) {
    if (d.type === 'FD' && !d.actual_finish) missing.push({ kind: 'predecesseur', id: d.pred_id, label: `Travaux préalables non terminés : ${d.name}` });
    if (d.type === 'DD' && !d.actual_start) missing.push({ kind: 'predecesseur', id: d.pred_id, label: `Tâche préalable non commencée : ${d.name}` });
  }
  for (const n of db.prepare(`SELECT * FROM nonconformities WHERE task_id=? AND severity='critique' AND status<>'cloturee'`).all(taskId) as any[])
    missing.push({ kind: 'nc', id: n.id, label: `Non-conformité critique ouverte : ${n.title}` });
  const auth = db.prepare('SELECT * FROM start_authorizations WHERE task_id=? AND revoked_at IS NULL ORDER BY id DESC').get(taskId) as any;
  return { task_id: taskId, name: task?.name, ready: missing.length === 0, missing, authorization: auth ?? null };
}

export function preparationPlan(db: DB, pid: number, today: string) {
  const p = project(db, pid);
  const sched = runSchedule(db, pid);
  const { projectCal } = loadCalendars(db, pid);
  const prereqs = db.prepare('SELECT * FROM prerequisites WHERE project_id=?').all(pid) as Prereq[];
  const links = db.prepare('SELECT l.* FROM prerequisite_links l JOIN prerequisites p ON p.id=l.prerequisite_id WHERE p.project_id=?').all(pid) as any[];
  const tasks = db.prepare('SELECT * FROM tasks WHERE project_id=?').all(pid) as any[];
  const target = new Map<number, string | null>(); const latest = new Map<number, string | null>();
  for (const t of tasks) { target.set(t.id, sched.tasks[t.id]?.es ?? t.planned_start ?? null); latest.set(t.id, sched.tasks[t.id]?.ls ?? null); }
  if (!projectCal) return { error: 'Aucun calendrier : dates non calculables', couples: [], prereqs: [] };
  let planned;
  try {
    planned = planPrerequisites({ prereqs, links, taskTargetStart: target, taskLatestStart: latest, today, cal: projectCal, basis: p.prep_day_basis, orderBeforeApproval: !!p.order_before_approval_allowed });
  } catch (e) { return { error: (e as Error).message, couples: [], prereqs: [] }; }
  const prices = new Map((db.prepare('SELECT id,number,designation FROM prices WHERE project_id=?').all(pid) as any[]).map(x => [x.id, x]));
  const locs = new Map((db.prepare('SELECT id,code,name FROM locations WHERE project_id=?').all(pid) as any[]).map(x => [x.id, x]));
  const taskMap = new Map(tasks.map(t => [t.id, t]));
  const links2 = db.prepare('SELECT tp.* FROM task_prices tp JOIN tasks t ON t.id=tp.task_id WHERE t.project_id=?').all(pid) as any[];
  const couples = new Map<string, any>();
  const minD = (a: string | null | undefined, b: string | null | undefined) => (!a ? b ?? null : !b ? a : a < b ? a : b);
  for (const l of links2) {
    const t = taskMap.get(l.task_id); const loc = l.location_id ?? t.location_id ?? null;
    const key = `${l.price_id}:${loc ?? 0}`;
    const c = couples.get(key) ?? { price_id: l.price_id, price_number: prices.get(l.price_id)?.number, designation: prices.get(l.price_id)?.designation, location_id: loc, location: loc ? `${locs.get(loc)?.code} — ${locs.get(loc)?.name}` : '—',
      task_ids: [], target_start: null, latest_start: null, earliest_possible: null, study_start: null, submission: null, approval: null, order: null, delivery: null,
      prerequisites_open: [], controls: [], blockers: [], responsibles: new Set<string>(), next_actions: [], calculable: true, missing: [], started: true };
    c.task_ids.push(t.id);
    if (!t.actual_start) c.started = false;
    c.target_start = minD(c.target_start, target.get(t.id));
    c.latest_start = minD(c.latest_start, latest.get(t.id));
    const e = planned.earliestStartByTask.get(t.id);
    const cpmEs = sched.tasks[t.id]?.es ?? null;
    const ep = e ? (e.date ? (cpmEs && cpmEs > e.date ? cpmEs : e.date) : null) : cpmEs;
    if (e && !e.date) { c.calculable = false; c.missing.push(e.reason); }
    c.earliest_possible = c.earliest_possible == null ? ep : ep && ep > c.earliest_possible ? ep : c.earliest_possible;
    for (const pr of prereqs.filter(x => x.task_id === t.id && (x.price_id == null || x.price_id === l.price_id))) {
      const pl = planned.plans.get(pr.id)!;
      if (!pl.calculable) { c.calculable = false; c.missing.push(`${pr.title} : ${pl.missing.join(', ')}`); }
      c.study_start = minD(c.study_start, pl.latest.study_start);
      c.submission = minD(c.submission, pl.latest.submission);
      c.approval = minD(c.approval, pl.latest.approval);
      c.order = minD(c.order, pl.latest.order);
      c.delivery = minD(c.delivery, pl.latest.delivery);
      const sat = prereqSatisfied(pr, openConditions(db, pr.id));
      if (pr.required && !sat.ok) c.prerequisites_open.push({ id: pr.id, title: pr.title, type: pr.type, status: pr.status, why: sat.why, overdue: pl.overdue });
      if (pr.blocking_reason) c.blockers.push(`${pr.title} : ${pr.blocking_reason}`);
      if (pr.responsible) c.responsibles.add(pr.responsible);
      if (pr.next_action) c.next_actions.push(`${pr.title} : ${pr.next_action}`);
    }
    for (const cp of db.prepare(`SELECT title,type,status FROM control_points WHERE (task_id=? OR blocks_task_id=?) AND status NOT IN ('conforme','leve')`).all(t.id, t.id) as any[]) c.controls.push(`${cp.title} (${cp.status})`);
    for (const d of db.prepare('SELECT t.name FROM dependencies d JOIN tasks t ON t.id=d.pred_id WHERE d.succ_id=? AND t.actual_finish IS NULL').all(t.id) as any[]) c.controls.push(`Préalable : ${d.name}`);
    couples.set(key, c);
  }
  return {
    today, basis: p.prep_day_basis, schedule_errors: sched.errors,
    couples: [...couples.values()].map(c => ({ ...c, responsibles: [...c.responsibles], missing: [...new Set(c.missing)] })),
    prereqs: prereqs.map(pr => ({ ...pr, plan: planned!.plans.get(pr.id), task_name: taskMap.get(pr.task_id)?.name })),
  };
}
