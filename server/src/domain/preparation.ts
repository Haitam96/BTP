// Rétroplanning de préparation : à partir de la date de début d'une tâche, calcule à rebours
// les dates de lancement des études, soumission, approbation, commande et livraison.
// Étapes séquentielles : délais cumulés. Branches parallèles (études / achats lorsque la commande
// peut précéder l'approbation) : la branche la plus contraignante fixe la date.
import { WorkCalendar, shiftBy, toDay, toIso } from './calendar.js';

export interface Prereq {
  id: number; task_id: number; price_id: number | null; type: string; title: string; required: number; needs_submission: number;
  status: string; revision: number; responsible: string | null;
  prep_days: number | null; review_days: number | null; expected_resubmissions: number; resubmission_days: number | null;
  procurement: number; order_requires_approval: number; order_processing_days: number | null; manufacturing_days: number | null;
  transport_days: number | null; reception_control_days: number | null; margin_days: number | null;
  actual_submission: string | null; actual_response: string | null; order_date: string | null; delivery_date: string | null;
  proof_file_id: number | null; proof_reference: string | null; blocking_reason: string | null; next_action: string | null;
}
export interface StepDates { study_start?: string | null; submission?: string | null; approval?: string | null; order_launch?: string | null; order?: string | null; delivery?: string | null; available?: string | null; completion?: string | null }
export interface PrereqPlan {
  id: number; calculable: boolean; missing: string[]; latest: StepDates; target: StepDates; earliest: StepDates;
  overdue: string[]; done: boolean; notes: string[];
}

const DONE = new Set(['accepte', 'sans_objet']);
export function prereqSatisfied(p: Prereq, openConditions: number): { ok: boolean; why?: string } {
  if (p.status === 'sans_objet') return { ok: true };
  if (p.status === 'accepte_avec_observations') {
    if (openConditions > 0) return { ok: false, why: `${openConditions} observation(s) à lever` };
  } else if (p.status !== 'accepte') return { ok: false, why: `statut « ${p.status} »` };
  if (!p.proof_file_id && !p.proof_reference) return { ok: false, why: 'justificatif manquant' };
  return { ok: true };
}

function needFields(p: Prereq, orderBeforeApprovalAllowed: boolean): string[] {
  const miss: string[] = [];
  if (p.prep_days == null) miss.push('délai de préparation');
  if (p.needs_submission) {
    if (p.review_days == null) miss.push('délai de revue');
    if (p.expected_resubmissions > 0 && p.resubmission_days == null) miss.push('délai de reprise');
  }
  if (p.procurement) {
    if (p.order_processing_days == null) miss.push('délai de passation');
    if (p.manufacturing_days == null) miss.push('délai de fabrication');
    if (p.transport_days == null) miss.push('délai de transport');
    if (p.reception_control_days == null) miss.push('délai de contrôle à réception');
  }
  void orderBeforeApprovalAllowed;
  return miss;
}

/**
 * @param needStart  date de début de la tâche (cible = planning courant, au plus tard = LS du CPM)
 * @param dependents prérequis qui ne peuvent démarrer qu'après celui-ci (doivent être déjà calculés)
 */
function backward(p: Prereq, needStart: number, completionCap: number | null, cal: WorkCalendar, basis: 'ouvres' | 'calendaires', orderBeforeApproval: boolean): StepDates & { _completion: number } {
  const S = (d: number, n: number) => shiftBy(cal, basis, d, -n);
  const availNeeded = S(needStart, p.margin_days ?? 0);
  const out: StepDates = {};
  let approvalLatest: number | null = null; let orderLatest: number | null = null;
  if (p.procurement) {
    const deliv = S(availNeeded, p.reception_control_days!);
    orderLatest = S(S(deliv, p.transport_days!), p.manufacturing_days!);
    out.available = toIso(availNeeded); out.delivery = toIso(deliv); out.order = toIso(orderLatest);
    out.order_launch = toIso(S(orderLatest, p.order_processing_days!));
  }
  let completion: number;
  if (p.needs_submission) {
    const mustBeforeOrder = p.procurement && (p.order_requires_approval || !orderBeforeApproval);
    approvalLatest = mustBeforeOrder ? Math.min(orderLatest!, availNeeded) : availNeeded;
    if (completionCap != null) approvalLatest = Math.min(approvalLatest, completionCap);
    let sub = S(approvalLatest, p.review_days!);
    for (let i = 0; i < p.expected_resubmissions; i++) sub = S(S(sub, p.review_days!), p.resubmission_days!);
    out.approval = toIso(approvalLatest); out.submission = toIso(sub); out.study_start = toIso(S(sub, p.prep_days!));
    completion = approvalLatest;
  } else {
    let ready = p.procurement ? S(orderLatest!, p.order_processing_days!) : availNeeded;
    if (completionCap != null) ready = Math.min(ready, completionCap);
    out.study_start = toIso(S(ready, p.prep_days!));
    completion = p.procurement ? availNeeded : ready;
  }
  out.completion = toIso(completion);
  return { ...out, _completion: completion };
}

function forward(p: Prereq, today: number, predCompletion: number | null, cal: WorkCalendar, basis: 'ouvres' | 'calendaires', orderBeforeApproval: boolean, notes: string[]): StepDates & { _completion: number; _available: number } {
  const F = (d: number, n: number) => shiftBy(cal, basis, d, n);
  const base = Math.max(today, predCompletion ?? today);
  const out: StepDates = {};
  let approval: number | null = null;
  if (p.needs_submission) {
    const accepted = p.status === 'accepte' || p.status === 'accepte_avec_observations';
    if (accepted && p.actual_response) approval = toDay(p.actual_response);
    else {
      let submitted: number;
      if (p.actual_submission && ['soumis', 'en_examen'].includes(p.status)) submitted = toDay(p.actual_submission);
      else if ((p.status === 'refuse' || p.status === 'a_resoumettre') && p.actual_response) submitted = F(Math.max(base, toDay(p.actual_response)), p.resubmission_days ?? 0);
      else submitted = F(base, p.prep_days!);
      out.submission = toIso(submitted);
      approval = F(submitted, p.review_days!);
      const remaining = Math.max(0, p.expected_resubmissions - p.revision);
      for (let i = 0; i < remaining; i++) approval = F(F(approval, p.resubmission_days!), p.review_days!);
      if (approval < today) { notes.push('Réponse attendue dépassée : relancer l\'approbateur'); approval = today; }
    }
    out.approval = toIso(approval);
  }
  let available: number;
  let completion: number;
  if (p.procurement) {
    let order: number;
    if (p.order_date && toDay(p.order_date) <= today) order = toDay(p.order_date);
    else {
      order = F(base, p.order_processing_days!);
      if (approval != null && (p.order_requires_approval || !orderBeforeApproval)) order = Math.max(order, approval);
    }
    const deliv = p.delivery_date && toDay(p.delivery_date) <= today ? toDay(p.delivery_date) : F(F(order, p.manufacturing_days!), p.transport_days!);
    available = F(deliv, p.reception_control_days!);
    out.order = toIso(order); out.delivery = toIso(deliv); out.available = toIso(available);
    completion = approval ?? available;
  } else {
    available = approval ?? (DONE.has(p.status) ? today : F(base, p.prep_days!));
    completion = available;
  }
  out.completion = toIso(completion);
  return { ...out, _completion: completion, _available: Math.max(available, approval ?? 0) };
}

export function planPrerequisites(opts: {
  prereqs: Prereq[]; links: { prerequisite_id: number; depends_on_id: number }[];
  taskTargetStart: Map<number, string | null>; taskLatestStart: Map<number, string | null>;
  today: string; cal: WorkCalendar; basis: 'ouvres' | 'calendaires'; orderBeforeApproval: boolean;
}): { plans: Map<number, PrereqPlan>; earliestStartByTask: Map<number, { date: string | null; reason?: string }> } {
  const { prereqs, links, cal, basis } = opts;
  const today = toDay(opts.today);
  const byId = new Map(prereqs.map(p => [p.id, p]));
  const dependents = new Map<number, number[]>(); const dependsOn = new Map<number, number[]>();
  for (const l of links) {
    if (!byId.has(l.prerequisite_id) || !byId.has(l.depends_on_id)) continue;
    (dependents.get(l.depends_on_id) ?? dependents.set(l.depends_on_id, []).get(l.depends_on_id)!).push(l.prerequisite_id);
    (dependsOn.get(l.prerequisite_id) ?? dependsOn.set(l.prerequisite_id, []).get(l.prerequisite_id)!).push(l.depends_on_id);
  }
  // ordre topologique (prédécesseurs d'abord)
  const order: number[] = []; const seen = new Set<number>(); const visiting = new Set<number>();
  const visit = (id: number) => { if (seen.has(id)) return; if (visiting.has(id)) throw new Error('Cycle entre prérequis'); visiting.add(id); for (const d of dependsOn.get(id) ?? []) visit(d); visiting.delete(id); seen.add(id); order.push(id); };
  for (const p of prereqs) visit(p.id);

  const plans = new Map<number, PrereqPlan>();
  const missingOf = new Map<number, string[]>();
  for (const p of prereqs) missingOf.set(p.id, needFields(p, opts.orderBeforeApproval));
  const chainMissing = (id: number): string[] => [...missingOf.get(id)!, ...(dependents.get(id) ?? []).flatMap(chainMissing)];

  const lat = new Map<number, number>(); const tgt = new Map<number, number>();
  const latDates = new Map<number, StepDates>(); const tgtDates = new Map<number, StepDates>();
  for (const id of [...order].reverse()) {
    const p = byId.get(id)!;
    const miss = chainMissing(id);
    for (const [mode, store, dates, src] of [['latest', lat, latDates, opts.taskLatestStart], ['target', tgt, tgtDates, opts.taskTargetStart]] as const) {
      const need = src.get(p.task_id);
      if (!need || miss.length) { dates.set(id, {}); continue; }
      const deps = dependents.get(id) ?? [];
      const caps = deps.map(d => dates.get(d)?.study_start).filter(Boolean).map(s => toDay(s!));
      if (deps.length && caps.length < deps.length) { dates.set(id, {}); continue; }
      const r = backward(p, toDay(need), caps.length ? Math.min(...caps) : null, cal, basis, opts.orderBeforeApproval);
      store.set(id, r._completion); const { _completion, ...rest } = r; void _completion; dates.set(id, rest);
      void mode;
    }
  }
  const earliestCompletion = new Map<number, number>(); const earliestAvail = new Map<number, number>();
  const earDates = new Map<number, StepDates>(); const notesOf = new Map<number, string[]>();
  for (const id of order) {
    const p = byId.get(id)!; const notes: string[] = []; notesOf.set(id, notes);
    const preds = dependsOn.get(id) ?? [];
    if (missingOf.get(id)!.length || preds.some(d => !earliestCompletion.has(d))) { earDates.set(id, {}); continue; }
    const predC = preds.length ? Math.max(...preds.map(d => earliestCompletion.get(d)!)) : null;
    const r = forward(p, today, predC, cal, basis, opts.orderBeforeApproval, notes);
    earliestCompletion.set(id, r._completion); earliestAvail.set(id, shiftBy(cal, basis, r._available, p.margin_days ?? 0));
    const { _completion, _available, ...rest } = r; void _completion; void _available; earDates.set(id, rest);
  }
  for (const p of prereqs) {
    const miss = chainMissing(p.id);
    const latest = latDates.get(p.id) ?? {}; const done = DONE.has(p.status) || p.status === 'accepte_avec_observations';
    const overdue: string[] = [];
    if (!done && latest.study_start && toDay(latest.study_start) < today && !p.actual_submission) overdue.push('Lancement des études en retard sur la date au plus tard');
    if (!done && latest.submission && toDay(latest.submission) < today && !p.actual_submission) overdue.push('Soumission en retard');
    if (p.procurement && !p.order_date && latest.order && toDay(latest.order) < today) overdue.push('Commande en retard');
    const notes = notesOf.get(p.id) ?? [];
    if (p.margin_days == null) notes.push('Marge de sécurité non définie (0 j retenu)');
    if (p.procurement && !p.order_requires_approval && !opts.orderBeforeApproval) notes.push('La procédure du projet n\'autorise pas la commande avant approbation : commande décalée après approbation');
    plans.set(p.id, { id: p.id, calculable: miss.length === 0, missing: [...new Set(miss)], latest, target: tgtDates.get(p.id) ?? {}, earliest: earDates.get(p.id) ?? {}, overdue, done, notes });
  }
  const earliestStartByTask = new Map<number, { date: string | null; reason?: string }>();
  const tasks = new Set(prereqs.map(p => p.task_id));
  for (const t of tasks) {
    const req = prereqs.filter(p => p.task_id === t && p.required && p.status !== 'sans_objet');
    if (req.some(p => !earliestAvail.has(p.id))) { earliestStartByTask.set(t, { date: null, reason: 'Délai(s) de préparation manquant(s)' }); continue; }
    const d = req.length ? Math.max(...req.map(p => earliestAvail.get(p.id)!)) : today;
    earliestStartByTask.set(t, { date: toIso(cal.snapFwd(d)) });
  }
  return { plans, earliestStartByTask };
}
