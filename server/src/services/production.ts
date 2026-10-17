import type { DB } from '../lib/db.js';
import { toDay, type WorkCalendar } from '../domain/calendar.js';
import { loadCalendars } from './planning.js';
import { round2 } from '../domain/numbers.js';

export type QtyBasis = 'declaree' | 'controlee' | 'acceptee';
const BASIS_STATUSES: Record<QtyBasis, string[]> = {
  declaree: ['declaree', 'controlee', 'acceptee'],
  controlee: ['controlee', 'acceptee'],
  acceptee: ['acceptee'],
};

export function approvedBaseline(db: DB, pid: number) {
  return db.prepare(`SELECT * FROM baselines WHERE project_id=? AND status='approuvee' ORDER BY approved_at DESC, id DESC LIMIT 1`).get(pid) as any;
}

/** Fraction planifiée (0..1) d'une tâche à la fin du jour `date`, linéaire sur ses jours travaillés. */
export function plannedFraction(cal: WorkCalendar, start: string | null, finish: string | null, date: string): number | null {
  if (!start || !finish) return null;
  const s = toDay(start), f = toDay(finish) + 1, d = toDay(date) + 1;
  if (d <= s) return 0;
  if (d >= f) return 1;
  const tot = cal.countWork(s, f);
  return tot <= 0 ? 1 : cal.countWork(s, d) / tot;
}

export function revisedQty(db: DB, priceId: number, contractQty: number | null) {
  const variation = (db.prepare(`SELECT coalesce(sum(cl.qty_variation),0) v, count(*) n FROM change_lines cl JOIN changes c ON c.id=cl.change_id WHERE cl.price_id=? AND c.status='approuve'`).get(priceId) as any);
  return { variation: variation.n ? variation.v : 0, revised: contractQty == null ? null : contractQty + variation.v };
}

export function lumpSumAmount(p: any): { amount: number | null; note?: string } {
  if (p.amount != null) return { amount: p.amount };
  if (p.unit_price != null && p.contract_qty != null) return { amount: p.unit_price * p.contract_qty };
  return { amount: null, note: 'Montant du forfait non déterminé (montant ou quantité absents)' };
}

export interface ProdOptions { date: string; basis: QtyBasis; lot_id?: number; location_id?: number; price_id?: number }

export function productionTable(db: DB, pid: number, o: ProdOptions) {
  const { projectCal } = loadCalendars(db, pid);
  const baseline = approvedBaseline(db, pid);
  const prices = db.prepare(`SELECT p.*, l.code lot_code, l.name lot_name FROM prices p LEFT JOIN lots l ON l.id=p.lot_id WHERE p.project_id=? AND p.active=1 ${o.lot_id ? 'AND p.lot_id=' + Number(o.lot_id) : ''} ${o.price_id ? 'AND p.id=' + Number(o.price_id) : ''} ORDER BY l.sort_order, p.lot_id, p.id`).all(pid) as any[];
  const locFilter = o.location_id ? locationDescendants(db, pid, Number(o.location_id)) : null;
  const inLoc = (locId: number | null) => !locFilter || (locId != null && locFilter.has(locId));
  const statuses = BASIS_STATUSES[o.basis];
  const rows: any[] = [];
  const blTasks = baseline ? new Map((db.prepare('SELECT * FROM baseline_tasks WHERE baseline_id=?').all(baseline.id) as any[]).map(b => [b.task_id, b])) : null;

  for (const p of prices) {
    const alerts: string[] = [];
    const { variation, revised } = revisedQty(db, p.id, p.contract_qty);
    const entries = (db.prepare('SELECT * FROM quantity_entries WHERE price_id=? AND date<=?').all(p.id, o.date) as any[]).filter(e => inLoc(e.location_id));
    const valid = entries.filter(e => !e.is_rework && e.status !== 'refusee');
    const sum = (arr: any[]) => arr.reduce((s, e) => s + e.quantity, 0);
    const declared = sum(valid);
    const controlled = sum(valid.filter(e => e.status === 'controlee' || e.status === 'acceptee'));
    const accepted = sum(valid.filter(e => e.status === 'acceptee'));
    const refused = sum(entries.filter(e => e.status === 'refusee'));
    const rework = sum(entries.filter(e => e.is_rework));
    const day = sum(valid.filter(e => e.date === o.date));
    const basisQty = sum(valid.filter(e => statuses.includes(e.status)));
    const attached = (db.prepare(`SELECT coalesce(sum(q.quantity),0) s FROM quantity_entries q JOIN attachments a ON a.id=q.attachment_id WHERE q.price_id=? AND a.status='contradictoire_valide' AND q.status='acceptee' AND q.is_rework=0`).get(p.id) as any).s;
    const lastSit = db.prepare(`SELECT sl.*, s.id sid, s.net_period FROM situation_lines sl JOIN situations s ON s.id=sl.situation_id WHERE sl.price_id=? AND s.status='approuvee' AND s.period_end<=? ORDER BY s.number DESC, s.version DESC LIMIT 1`).get(p.id, o.date) as any;
    const paidSit = db.prepare(`SELECT sl.amount_cumulative FROM situation_lines sl JOIN situations s ON s.id=sl.situation_id WHERE sl.price_id=? AND s.status='approuvee'
      AND (SELECT coalesce(sum(amount),0) FROM payments pa WHERE pa.situation_id=s.id AND pa.status='recu') >= s.net_period - 0.01 ORDER BY s.number DESC LIMIT 1`).get(p.id) as any;

    // Avancement
    let progress: number | null = null; let progressNote: string | undefined; let value: number | null = null;
    const isForfait = p.price_kind === 'forfait';
    if (isForfait) {
      const ms = db.prepare('SELECT * FROM price_milestones WHERE price_id=?').all(p.id) as any[];
      if (!ms.length) progressNote = 'Forfait sans jalons validés : avancement non calculable';
      else {
        const pct = ms.filter(m => (o.basis === 'acceptee' ? m.status === 'accepte' : m.status !== 'a_faire') && (!m.achieved_at || m.achieved_at <= o.date)).reduce((s, m) => s + m.pct, 0);
        progress = pct / 100;
        const la = lumpSumAmount(p); if (la.amount != null) value = round2(la.amount * progress); else progressNote = la.note;
        const tot = ms.reduce((s, m) => s + m.pct, 0); if (Math.abs(tot - 100) > 0.01) alerts.push(`Jalons du forfait = ${tot} % (≠ 100 %)`);
      }
    } else {
      if (revised == null) progressNote = 'Quantité contractuelle absente : avancement non calculable';
      else if (revised <= 0) progressNote = 'Quantité révisée nulle : avancement non calculable';
      else progress = basisQty / revised;
      if (p.unit_price != null) value = round2(basisQty * p.unit_price);
    }
    const remaining = !isForfait && revised != null ? revised - basisQty : null;
    if (remaining != null && remaining < -1e-9) alerts.push(`Dépassement de ${round2(-remaining)} ${p.unit ?? ''} sur la quantité révisée`);
    if (p.unit_price == null) alerts.push('Prix unitaire absent (≠ gratuit)');
    if (p.origin === 'supplementaire_non_approuve') alerts.push('Travaux supplémentaires non approuvés');
    if (p.extraction_status !== 'valide') alerts.push('Prix non validé');
    if (entries.some(e => e.unit && p.unit_norm && e.unit !== p.unit && e.unit !== p.unit_norm)) alerts.push('Unités de saisie hétérogènes');

    // Prévu à date (référence approuvée sinon planning courant)
    const links = db.prepare(`SELECT tp.*, t.planned_start, t.planned_finish, t.responsible, t.location_id tloc, t.name tname, t.actual_start, t.actual_finish FROM task_prices tp JOIN tasks t ON t.id=tp.task_id WHERE tp.price_id=? AND tp.role='production'`).all(p.id) as any[];
    const linksF = links.filter(l => inLoc(l.location_id ?? l.tloc));
    let planned: number | null = 0; let plannedBasis = baseline ? `référence « ${baseline.name} »` : 'planning courant (aucune référence approuvée)';
    for (const l of linksF) {
      const bt = blTasks?.get(l.task_id);
      const s = bt ? bt.start : l.planned_start, f = bt ? bt.finish : l.planned_finish;
      const fr = projectCal ? plannedFraction(projectCal, s, f, o.date) : null;
      if (l.allocated_qty == null || fr == null) { planned = null; break; }
      planned += l.allocated_qty * fr;
    }
    if (!linksF.length) { planned = null; plannedBasis = 'aucune tâche liée'; }
    if (isForfait) planned = null;

    const hours = (db.prepare(`SELECT coalesce(sum(h.hours),0) s FROM hour_allocations h JOIN attendance a ON a.id=h.attendance_id JOIN daily_reports r ON r.id=a.report_id WHERE h.price_id=? AND r.date<=?`).get(p.id, o.date) as any).s;
    const dayHead = (db.prepare(`SELECT coalesce(sum(a.headcount),0) s FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE r.date=? AND r.project_id=? AND a.id IN (SELECT attendance_id FROM hour_allocations WHERE price_id=?)`).get(o.date, pid, p.id) as any).s;
    const plannedStart = linksF.map(l => l.planned_start).filter(Boolean).sort()[0] ?? null;
    const plannedFinish = linksF.map(l => l.planned_finish).filter(Boolean).sort().slice(-1)[0] ?? null;
    const blFinish = blTasks ? linksF.map(l => blTasks.get(l.task_id)?.finish).filter(Boolean).sort().slice(-1)[0] ?? null : null;
    const delay = plannedFinish && blFinish && projectCal ? projectCal.countWork(toDay(blFinish), toDay(plannedFinish)) : null;
    const actualStart = valid.map(e => e.date).sort()[0] ?? null;

    // Rendement observé et délai restant estimé
    const workedDays = new Set(valid.map(e => e.date)).size;
    const dailyRate = workedDays ? declared / workedDays : null;
    const estRemainingDays = remaining != null && remaining > 0 && dailyRate ? Math.ceil(remaining / dailyRate) : null;

    const taskIds = links.map(l => l.task_id);
    const prereqs = taskIds.length ? db.prepare(`SELECT status, type, procurement, blocking_reason, title FROM prerequisites WHERE (price_id=? OR (price_id IS NULL AND task_id IN (${taskIds.join(',')})))`).all(p.id) as any[] : db.prepare('SELECT status,type,procurement,blocking_reason,title FROM prerequisites WHERE price_id=?').all(p.id) as any[];
    const docs = prereqs.filter(x => !x.procurement);
    const docState = docs.length ? `${docs.filter(x => ['accepte', 'sans_objet'].includes(x.status)).length}/${docs.length} acceptés${docs.some(x => x.status === 'refuse') ? ' · refus' : ''}${docs.some(x => x.status === 'accepte_avec_observations') ? ' · avec observations' : ''}` : '—';
    const proc = prereqs.filter(x => x.procurement);
    const poLines = db.prepare(`SELECT coalesce(sum(pl.quantity),0) ordered, (SELECT coalesce(sum(d.qty_conform),0) FROM deliveries d JOIN po_lines x ON x.id=d.po_line_id WHERE x.price_id=?) conform FROM po_lines pl JOIN purchase_orders po ON po.id=pl.po_id WHERE pl.price_id=? AND po.status NOT IN ('annulee','brouillon')`).get(p.id, p.id) as any;
    const procState = proc.length ? `${proc.filter(x => x.status === 'accepte').length}/${proc.length} confirmés` : (poLines.ordered ? `commandé ${round2(poLines.ordered)} / conforme ${round2(poLines.conform)}` : '—');
    const blockers = [
      ...prereqs.filter(x => x.blocking_reason).map(x => `${x.title} : ${x.blocking_reason}`),
      ...(taskIds.length ? (db.prepare(`SELECT e.description FROM report_events e WHERE e.type='blocage' AND e.resolved=0 AND (e.price_id=? OR e.task_id IN (${taskIds.join(',')}))`).all(p.id) as any[]).map(e => e.description) : []),
    ];

    rows.push({
      price_id: p.id, number: p.number, designation: p.designation, unit: p.unit, unit_norm: p.unit_norm, price_kind: p.price_kind, origin: p.origin,
      lot_id: p.lot_id, lot: p.lot_code ? `${p.lot_code} — ${p.lot_name}` : '—', extraction_status: p.extraction_status,
      initial_qty: p.contract_qty, approved_variation: variation, revised_qty: revised,
      planned_to_date: planned == null ? null : round2(planned), planned_basis: plannedBasis,
      day_qty: day, declared_qty: declared, controlled_qty: controlled, accepted_qty: accepted, refused_qty: refused, rework_qty: rework,
      basis_qty: basisQty, remaining_qty: remaining == null ? null : round2(remaining), progress, progress_note: progressNote,
      unit_price: p.unit_price, value_realized: value,
      attached_qty: attached, attached_amount: p.unit_price != null ? round2(attached * p.unit_price) : null,
      invoiced_qty: lastSit?.cumulative_qty ?? 0, invoiced_amount: lastSit?.amount_cumulative ?? 0, paid_amount: paidSit?.amount_cumulative ?? 0,
      hours, day_headcount: dayHead, productivity: hours > 0 ? declared / hours : null, labour_ratio: declared > 0 ? hours / declared : null,
      planned_start: plannedStart, planned_finish: plannedFinish, baseline_finish: blFinish, delay_days: delay, actual_start: actualStart,
      daily_rate_observed: dailyRate, est_remaining_days: estRemainingDays,
      docs_state: docState, procurement_state: procState, blockers, responsible: [...new Set(links.map(l => l.responsible).filter(Boolean))].join(', '),
      task_ids: taskIds, alerts,
    });
  }

  // Avancement global pondéré par les montants contractuels (prix × quantité révisée, ou montant de forfait)
  let wTot = 0, wCov = 0, wDone = 0, unknownWeight = 0;
  for (const r of rows) {
    const p = prices.find(x => x.id === r.price_id);
    const w = r.price_kind === 'forfait' ? lumpSumAmount(p).amount : (r.revised_qty != null && r.unit_price != null ? r.revised_qty * r.unit_price : null);
    if (w == null) { unknownWeight++; continue; }
    wTot += w;
    if (r.progress != null) { wCov += w; wDone += w * Math.min(r.progress, 1); }
  }
  const summary = {
    date: o.date, basis: o.basis,
    method: 'Avancement global = Σ(montant contractuel révisé × avancement plafonné à 100 %) / Σ(montant des prix couverts). Montant = quantité révisée × PU, ou montant du forfait.',
    global_progress: wCov > 0 ? wDone / wCov : null,
    coverage: wTot > 0 ? wCov / wTot : null,
    prices_without_weight: unknownWeight,
    total_contract_amount: round2(wTot),
    value_realized: round2(rows.reduce((s, r) => s + (r.value_realized ?? 0), 0)),
    prices_with_alerts: rows.filter(r => r.alerts.length).length,
  };
  return { rows, summary };
}

export function locationDescendants(db: DB, pid: number, root: number): Set<number> {
  const all = db.prepare('SELECT id,parent_id FROM locations WHERE project_id=?').all(pid) as any[];
  const out = new Set<number>([root]); let changed = true;
  while (changed) { changed = false; for (const l of all) if (l.parent_id && out.has(l.parent_id) && !out.has(l.id)) { out.add(l.id); changed = true; } }
  return out;
}
