import type { DB } from '../lib/db.js';
import { toDay, toIso } from '../domain/calendar.js';
import { round2 } from '../domain/numbers.js';
import { loadCalendars, runSchedule, preparationPlan } from './planning.js';
import { approvedBaseline, plannedFraction, productionTable, revisedQty, type QtyBasis } from './production.js';
import { contractAmounts, costOverview } from './finance.js';

const BASIS: Record<QtyBasis, string> = { declaree: "('declaree','controlee','acceptee')", controlee: "('controlee','acceptee')", acceptee: "('acceptee')" };

function weekPoints(from: string, to: string): string[] {
  const out: string[] = []; let d = toDay(from); const end = toDay(to);
  while (d < end) { out.push(toIso(d)); d += 7; }
  out.push(to); return out;
}

/** Courbe en S : valeur contractuelle prévue (référence ou planning courant) et réalisée, même base de pondération. */
export function sCurve(db: DB, pid: number, basis: QtyBasis, lotId?: number) {
  const { projectCal } = loadCalendars(db, pid);
  const bl = approvedBaseline(db, pid);
  const links = db.prepare(`SELECT tp.task_id, tp.price_id, tp.allocated_qty, p.unit_price, p.lot_id, p.price_kind, t.planned_start, t.planned_finish, b.start bstart, b.finish bfinish
    FROM task_prices tp JOIN tasks t ON t.id=tp.task_id JOIN prices p ON p.id=tp.price_id
    LEFT JOIN baseline_tasks b ON b.task_id=t.id AND b.baseline_id=?
    WHERE t.project_id=? AND tp.role='production' AND p.active=1 ${lotId ? 'AND p.lot_id=' + Number(lotId) : ''}`).all(bl?.id ?? -1, pid) as any[];
  const usable = links.filter(l => l.price_kind !== 'forfait' && l.unit_price != null && l.allocated_qty != null && (bl ? l.bstart && l.bfinish : l.planned_start && l.planned_finish));
  const excluded = links.length - usable.length;
  if (!projectCal || !usable.length) return { points: [], basis, weighting: 'valeur contractuelle (quantité × PU)', reference: bl?.name ?? null, excluded_links: excluded, note: 'Données insuffisantes : aucune tâche liée avec quantité allouée, PU et dates.' };
  const priceIds = [...new Set(usable.map(l => l.price_id))];
  const starts = usable.map(l => bl ? l.bstart : l.planned_start).sort(); const ends = usable.map(l => bl ? l.bfinish : l.planned_finish).sort();
  const today = new Date().toISOString().slice(0, 10);
  const firstEntry = (db.prepare(`SELECT min(date) d, max(date) m FROM quantity_entries WHERE project_id=?`).get(pid) as any);
  const from = [starts[0], firstEntry.d].filter(Boolean).sort()[0];
  const to = [ends[ends.length - 1], firstEntry.m].filter(Boolean).sort().slice(-1)[0];
  const pts = weekPoints(from, to);
  const realLimit = [today, firstEntry.m].filter(Boolean).sort().slice(-1)[0];
  const planTotal = usable.reduce((s, l) => s + l.allocated_qty * l.unit_price, 0);
  const points = pts.map(d => {
    const planned = usable.reduce((s, l) => s + l.allocated_qty * l.unit_price * (plannedFraction(projectCal, bl ? l.bstart : l.planned_start, bl ? l.bfinish : l.planned_finish, d) ?? 0), 0);
    const real = d <= realLimit ? (db.prepare(`SELECT coalesce(sum(q.quantity*p.unit_price),0) s FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.project_id=? AND q.date<=? AND q.is_rework=0 AND q.status IN ${BASIS[basis]} AND q.price_id IN (${priceIds.join(',')})`).get(pid, d) as any).s : null;
    return { date: d, planned: round2(planned), realized: real == null ? null : round2(real), planned_pct: planTotal ? planned / planTotal : null, realized_pct: real != null && planTotal ? real / planTotal : null };
  });
  const outside = (db.prepare(`SELECT coalesce(sum(q.quantity*p.unit_price),0) s FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.project_id=? AND q.is_rework=0 AND q.status IN ${BASIS[basis]} AND q.price_id NOT IN (${priceIds.join(',')})`).get(pid) as any).s;
  return { points, basis, weighting: 'valeur contractuelle (quantité allouée × PU), mêmes prix pour prévu et réalisé', reference: bl?.name ?? 'planning courant (pas de référence approuvée)', plan_total: round2(planTotal), excluded_links: excluded, realized_outside_scope: round2(outside) };
}

export function workforce(db: DB, pid: number, from?: string, to?: string) {
  const where = `r.project_id=? ${from ? `AND r.date>='${from.replace(/[^\d-]/g, '')}'` : ''} ${to ? `AND r.date<='${to.replace(/[^\d-]/g, '')}'` : ''}`;
  const byDay = db.prepare(`SELECT r.date, sum(CASE WHEN a.present=1 THEN a.headcount ELSE 0 END) headcount, sum((a.hours_normal)*a.headcount) hn, sum(a.hours_overtime*a.headcount) ho, sum(a.unproductive_hours*a.headcount) hu
    FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE ${where} GROUP BY r.date ORDER BY r.date`).all(pid);
  const byTrade = db.prepare(`SELECT coalesce(a.trade, w.trade, t.trade, 'Non précisé') trade, r.date, sum(CASE WHEN a.present=1 THEN a.headcount ELSE 0 END) headcount, sum((a.hours_normal+a.hours_overtime)*a.headcount) hours
    FROM attendance a JOIN daily_reports r ON r.id=a.report_id LEFT JOIN workers w ON w.id=a.worker_id LEFT JOIN teams t ON t.id=a.team_id WHERE ${where} GROUP BY 1, r.date ORDER BY r.date`).all(pid);
  const byCompany = db.prepare(`SELECT coalesce(c.name, 'Non précisée') company, sum(CASE WHEN a.present=1 THEN a.headcount ELSE 0 END) man_days, sum((a.hours_normal+a.hours_overtime)*a.headcount) hours
    FROM attendance a JOIN daily_reports r ON r.id=a.report_id LEFT JOIN workers w ON w.id=a.worker_id LEFT JOIN companies c ON c.id=coalesce(a.company_id, w.company_id) WHERE ${where} GROUP BY 1`).all(pid);
  const unproductive = db.prepare(`SELECT coalesce(a.unproductive_reason,'Non précisé') reason, sum(a.unproductive_hours*a.headcount) hours FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE ${where} AND a.unproductive_hours>0 GROUP BY 1`).all(pid);
  const absences = db.prepare(`SELECT coalesce(a.absence_reason,'Non précisé') reason, count(*) n FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE ${where} AND a.present=0 GROUP BY 1`).all(pid);
  // Incohérences : heures pointées non allouées / allocations > pointage
  const incoh = db.prepare(`SELECT r.date, a.id, coalesce(w.name, a.trade, 'ligne') who, (a.hours_normal+a.hours_overtime-a.unproductive_hours)*a.headcount productive, coalesce((SELECT sum(hours) FROM hour_allocations h WHERE h.attendance_id=a.id),0) allocated
    FROM attendance a JOIN daily_reports r ON r.id=a.report_id LEFT JOIN workers w ON w.id=a.worker_id WHERE ${where} AND a.present=1`).all(pid) as any[];
  const inconsistencies = incoh.filter(x => Math.abs(x.productive - x.allocated) > 0.01).map(x => ({ ...x, message: x.allocated < x.productive ? `${round2(x.productive - x.allocated)} h productives non affectées` : 'Allocation supérieure au pointage' }));
  return { by_day: byDay, by_trade: byTrade, by_company: byCompany, unproductive, absences, inconsistencies };
}

export function progressByLotZone(db: DB, pid: number, basis: QtyBasis, date: string) {
  const t = productionTable(db, pid, { date, basis });
  const lots = new Map<string, { lot: string; w: number; done: number; cov: number; total: number }>();
  for (const r of t.rows) {
    const k = r.lot; const g = lots.get(k) ?? { lot: k, w: 0, done: 0, cov: 0, total: 0 };
    const w = r.price_kind === 'forfait' ? (r.value_realized != null && r.progress ? r.value_realized / r.progress : null) : (r.revised_qty != null && r.unit_price != null ? r.revised_qty * r.unit_price : null);
    if (w != null) { g.total += w; if (r.progress != null) { g.cov += w; g.done += w * Math.min(1, r.progress); } }
    lots.set(k, g);
  }
  // Par zone : quantités réalisées / allouées par prix et zone, pondérées par la valeur allouée
  const zones = db.prepare(`SELECT l.id, l.code, l.name,
      sum(tp.allocated_qty*p.unit_price) alloc_value,
      sum(tp.allocated_qty*p.unit_price*min(1.0, coalesce((SELECT sum(q.quantity) FROM quantity_entries q WHERE q.price_id=tp.price_id AND q.location_id=coalesce(tp.location_id,t.location_id) AND q.is_rework=0 AND q.status IN ${BASIS[basis]} AND q.date<=?),0)/tp.allocated_qty)) done_value
    FROM task_prices tp JOIN tasks t ON t.id=tp.task_id JOIN prices p ON p.id=tp.price_id JOIN locations l ON l.id=coalesce(tp.location_id,t.location_id)
    WHERE t.project_id=? AND tp.role='production' AND tp.allocated_qty>0 AND p.unit_price IS NOT NULL AND p.price_kind<>'forfait' GROUP BY l.id ORDER BY l.sort_order, l.code`).all(date, pid) as any[];
  return {
    by_lot: [...lots.values()].map(g => ({ lot: g.lot, progress: g.cov ? g.done / g.cov : null, coverage: g.total ? g.cov / g.total : null })),
    by_zone: zones.map(z => ({ zone: `${z.code} — ${z.name}`, location_id: z.id, progress: z.alloc_value ? z.done_value / z.alloc_value : null })),
    method: 'Pondération par la valeur contractuelle ; par zone, seules les quantités allouées par zone sont prises en compte.',
  };
}

export function productivity(db: DB, pid: number) {
  // activité homogène = un prix (même unité) ; productivité hebdomadaire
  return db.prepare(`SELECT p.id price_id, p.number, p.designation, p.unit, strftime('%Y-%W', r.date) week, min(r.date) week_start,
      sum(h.hours) hours,
      (SELECT coalesce(sum(q.quantity),0) FROM quantity_entries q WHERE q.price_id=p.id AND q.is_rework=0 AND q.status<>'refusee' AND strftime('%Y-%W', q.date)=strftime('%Y-%W', r.date)) qty
    FROM hour_allocations h JOIN attendance a ON a.id=h.attendance_id JOIN daily_reports r ON r.id=a.report_id JOIN prices p ON p.id=h.price_id
    WHERE r.project_id=? GROUP BY p.id, week ORDER BY p.id, week`).all(pid).map((x: any) => ({ ...x, productivity: x.hours > 0 ? x.qty / x.hours : null }));
}

export function delays(db: DB, pid: number, today: string) {
  const sched = runSchedule(db, pid);
  const bl = approvedBaseline(db, pid);
  const { projectCal } = loadCalendars(db, pid);
  const tasks = db.prepare('SELECT t.*, b.start bstart, b.finish bfinish FROM tasks t LEFT JOIN baseline_tasks b ON b.task_id=t.id AND b.baseline_id=? WHERE t.project_id=?').all(bl?.id ?? -1, pid) as any[];
  const late = tasks.filter(t => t.bfinish && sched.tasks[t.id]?.finish && sched.tasks[t.id].finish! > t.bfinish).map(t => ({ id: t.id, name: t.name, baseline_finish: t.bfinish, current_finish: sched.tasks[t.id].finish, slip_days: projectCal ? projectCal.countWork(toDay(t.bfinish), toDay(sched.tasks[t.id].finish!)) : null, critical: sched.tasks[t.id].critical }));
  const overdueStart = tasks.filter(t => !t.actual_start && sched.tasks[t.id]?.es && sched.tasks[t.id].es! < today && t.kind !== 'resume').map(t => ({ id: t.id, name: t.name, planned_start: sched.tasks[t.id].es }));
  const soon = toIso(toDay(today) + 14);
  const upcoming = tasks.filter(t => !t.actual_start && sched.tasks[t.id]?.es && sched.tasks[t.id].es! >= today && sched.tasks[t.id].es! <= soon).map(t => ({ id: t.id, name: t.name, start: sched.tasks[t.id].es, critical: sched.tasks[t.id].critical }));
  const critical = sched.critical_ids.map(id => ({ id, name: tasks.find(t => t.id === id)?.name, es: sched.tasks[id].es, finish: sched.tasks[id].finish, total_float: sched.tasks[id].total_float }));
  return { project_finish: sched.project_finish, deadline: sched.deadline, baseline: bl?.name ?? null, late, overdue_start: overdueStart, upcoming, critical, errors: sched.errors, warnings: sched.warnings };
}

export function submissionsStats(db: DB, pid: number, today: string) {
  const plan = preparationPlan(db, pid, today) as any;
  const pr = plan.prereqs ?? [];
  const byStatus: Record<string, number> = {};
  for (const p of pr.filter((x: any) => x.needs_submission)) byStatus[p.status] = (byStatus[p.status] ?? 0) + 1;
  return {
    by_status: byStatus,
    late: pr.filter((x: any) => x.plan?.overdue?.length).map((x: any) => ({ id: x.id, title: x.title, task: x.task_name, overdue: x.plan.overdue, responsible: x.responsible })),
    refused: pr.filter((x: any) => x.status === 'refuse' || x.status === 'a_resoumettre').map((x: any) => ({ id: x.id, title: x.title, task: x.task_name, revision: x.revision })),
    awaiting: pr.filter((x: any) => ['soumis', 'en_examen'].includes(x.status)).map((x: any) => ({ id: x.id, title: x.title, due: x.due_response, late: x.due_response && x.due_response < today })),
    not_calculable: pr.filter((x: any) => x.plan && !x.plan.calculable).map((x: any) => ({ id: x.id, title: x.title, missing: x.plan.missing })),
  };
}

export function stockStatus(db: DB, pid: number, today: string) {
  const mats = db.prepare('SELECT * FROM materials WHERE project_id=?').all(pid) as any[];
  return mats.map(m => {
    const ordered = (db.prepare(`SELECT coalesce(sum(pl.quantity),0) s FROM po_lines pl JOIN purchase_orders po ON po.id=pl.po_id WHERE pl.material_id=? AND po.status IN ('validee','envoyee','livree_partiellement','livree')`).get(m.id) as any).s;
    const d = db.prepare(`SELECT coalesce(sum(d.qty_delivered),0) delivered, coalesce(sum(d.qty_conform),0) conform, coalesce(sum(d.qty_rejected),0) rejected, coalesce(sum(CASE WHEN d.qty_conform IS NULL THEN d.qty_delivered ELSE 0 END),0) pending_control FROM deliveries d JOIN po_lines pl ON pl.id=d.po_line_id WHERE pl.material_id=?`).get(m.id) as any;
    const mv = Object.fromEntries((db.prepare('SELECT type, sum(quantity) s FROM stock_moves WHERE material_id=? GROUP BY type').all(m.id) as any[]).map(r => [r.type, r.s]));
    const physical = d.conform - (mv.consommation ?? 0) - (mv.perte ?? 0) - (mv.retour_fournisseur ?? 0) + (mv.retour_stock ?? 0) + (mv.ajustement ?? 0);
    const reserved = Math.max(0, (mv.reservation ?? 0) - (mv.liberation ?? 0));
    const available = physical - reserved;
    // Besoin restant : quantité restante des prix liés × ratio × (1 + perte)
    const links = db.prepare('SELECT mp.*, p.contract_qty, p.number FROM material_prices mp JOIN prices p ON p.id=mp.price_id WHERE mp.material_id=?').all(m.id) as any[];
    let need: number | null = 0; const needNotes: string[] = [];
    for (const l of links) {
      const { revised } = revisedQty(db, l.price_id, l.contract_qty);
      if (revised == null) { need = null; needNotes.push(`${l.number} : quantité inconnue`); break; }
      const done = (db.prepare(`SELECT coalesce(sum(quantity),0) s FROM quantity_entries WHERE price_id=? AND is_rework=0 AND status<>'refusee'`).get(l.price_id) as any).s;
      need += Math.max(0, revised - done) * l.ratio * (1 + (m.waste_rate_pct ?? 0) / 100);
    }
    if (!links.length) { need = null; needNotes.push('Aucun ratio matériau/prix'); }
    const incoming = ordered - d.delivered;
    const alerts: string[] = [];
    if (reserved > physical + 1e-9) alerts.push(`Réservations (${round2(reserved)}) supérieures au stock physique (${round2(physical)})`);
    if (m.min_stock != null && available < m.min_stock) alerts.push('Stock disponible sous le minimum');
    if (need != null && available + incoming < need - 1e-9) alerts.push(`Rupture prévisible : besoin ${round2(need)} > disponible + à recevoir ${round2(available + incoming)}`);
    if (m.waste_rate_pct == null) alerts.push('Taux de perte non défini (0 % retenu)');
    void today;
    return { material_id: m.id, code: m.code, name: m.name, unit: m.unit, ordered: round2(ordered), delivered: round2(d.delivered), conform: round2(d.conform), rejected: round2(d.rejected), pending_control: round2(d.pending_control),
      consumed: round2(mv.consommation ?? 0), lost: round2(mv.perte ?? 0), reserved: round2(reserved), physical: round2(physical), available: round2(available), incoming: round2(incoming), remaining_need: need == null ? null : round2(need), need_notes: needNotes, alerts };
  });
}

export function purchasingAlerts(db: DB, pid: number, today: string) {
  const plan = preparationPlan(db, pid, today) as any;
  const soon = toIso(toDay(today) + 21);
  const critical = (plan.prereqs ?? []).filter((p: any) => p.procurement && !p.order_date && p.plan?.latest?.order && p.plan.latest.order <= soon)
    .map((p: any) => ({ id: p.id, title: p.title, task: p.task_name, order_latest: p.plan.latest.order, late: p.plan.latest.order < today, approval_status: p.status }));
  const deliveries = db.prepare(`SELECT po.number, po.supplier, po.expected_date, po.status FROM purchase_orders po WHERE po.project_id=? AND po.status IN ('validee','envoyee','livree_partiellement') ORDER BY po.expected_date`).all(pid) as any[];
  return { critical_orders: critical, expected_deliveries: deliveries.map(d => ({ ...d, late: d.expected_date && d.expected_date < today })), stock: stockStatus(db, pid, today) };
}

export function evm(db: DB, pid: number, date: string, basis: QtyBasis) {
  const t = productionTable(db, pid, { date, basis });
  const budgets = db.prepare('SELECT price_id, sum(amount) bac FROM cost_budget WHERE project_id=? AND price_id IS NOT NULL GROUP BY price_id').all(pid) as any[];
  const totalBudget = (db.prepare('SELECT coalesce(sum(amount),0) s FROM cost_budget WHERE project_id=?').get(pid) as any).s;
  let PV = 0, EV = 0, AC = 0, covered = 0; const excluded: string[] = [];
  for (const b of budgets) {
    const r = t.rows.find(x => x.price_id === b.price_id); if (!r) continue;
    const plannedFrac = r.price_kind === 'forfait' ? null : r.planned_to_date != null && r.revised_qty ? r.planned_to_date / r.revised_qty : null;
    if (r.progress == null || plannedFrac == null) { excluded.push(`${r.number} : ${r.progress == null ? 'avancement' : 'prévu à date'} non calculable`); continue; }
    PV += b.bac * Math.min(1, plannedFrac); EV += b.bac * Math.min(1, r.progress);
    AC += (db.prepare('SELECT coalesce(sum(amount),0) s FROM cost_actuals WHERE price_id=? AND date<=?').get(b.price_id, date) as any).s;
    covered += b.bac;
  }
  const unassigned = (db.prepare('SELECT coalesce(sum(amount),0) s FROM cost_actuals WHERE project_id=? AND price_id IS NULL AND date<=?').get(pid, date) as any).s;
  const ok = covered > 0;
  return {
    date, basis, available: ok, coverage: totalBudget ? covered / totalBudget : null,
    PV: ok ? round2(PV) : null, EV: ok ? round2(EV) : null, AC: ok ? round2(AC) : null,
    SPI: ok && PV > 0 ? EV / PV : null, CPI: ok && AC > 0 ? EV / AC : null,
    excluded, unassigned_actual_costs: round2(unassigned),
    formulas: {
      PV: 'Σ budget de coût du prix (BAC) × fraction prévue à date (référence approuvée sinon planning courant)',
      EV: 'Σ BAC × avancement physique (base de quantité choisie)',
      AC: 'Σ coûts réels imputés aux mêmes prix à date',
      SPI: 'EV / PV', CPI: 'EV / AC',
    },
    note: 'Base commune : budget de coût interne (et non le prix de vente). Les coûts réels non imputés à un prix sont exclus et signalés.',
  };
}

export function cashForecast(db: DB, pid: number) {
  const paidByMonth = db.prepare(`SELECT substr(date,1,7) month, sum(amount) s FROM payments WHERE project_id=? AND status='recu' GROUP BY 1 ORDER BY 1`).all(pid);
  const expected = db.prepare(`SELECT substr(date,1,7) month, sum(amount) s FROM payments WHERE project_id=? AND status='prevu' GROUP BY 1 ORDER BY 1`).all(pid);
  const situations = db.prepare(`SELECT s.id, s.number, s.version, s.period_end, s.status, s.gross_period, s.net_period, (SELECT coalesce(sum(amount),0) FROM payments p WHERE p.situation_id=s.id AND p.status='recu') paid FROM situations s WHERE s.project_id=? AND s.status<>'annulee' ORDER BY s.number, s.version`).all(pid);
  const costs = db.prepare(`SELECT substr(date,1,7) month, sum(amount) s FROM cost_actuals WHERE project_id=? GROUP BY 1 ORDER BY 1`).all(pid);
  return { paid_by_month: paidByMonth, expected_payments: expected, situations, costs_by_month: costs, contract: contractAmounts(db, pid), costs: costOverview(db, pid),
    note: 'Trésorerie prévisionnelle limitée aux règlements prévus saisis : aucun encaissement n\'est extrapolé sans délai de paiement validé.' };
}
