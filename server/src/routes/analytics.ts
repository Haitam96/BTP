import type { FastifyInstance } from 'fastify';
import { projectCtx } from '../lib/auth.js';
import { productionTable, type QtyBasis } from '../services/production.js';
import { sCurve, workforce, progressByLotZone, productivity, delays, submissionsStats, purchasingAlerts, evm, cashForecast, stockStatus } from '../services/analytics.js';
import { contractAmounts, costOverview } from '../services/finance.js';
import { suggestions } from '../services/optimisation.js';
import { runSchedule } from '../services/planning.js';

const today = () => new Date().toISOString().slice(0, 10);
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const basisOf = (b: unknown): QtyBasis => (b === 'acceptee' || b === 'controlee' ? b : 'declaree');

export function dashboard(db: any, pid: number, date: string, basis: QtyBasis) {
  const prod = productionTable(db, pid, { date, basis });
  const sched = runSchedule(db, pid);
  const wf = db.prepare(`SELECT coalesce(sum(CASE WHEN a.present=1 THEN a.headcount END),0) head, coalesce(sum((a.hours_normal+a.hours_overtime)*a.headcount),0) hours FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE r.project_id=? AND r.date=?`).get(pid, date);
  const lastReport = db.prepare('SELECT date, status FROM daily_reports WHERE project_id=? ORDER BY date DESC LIMIT 1').get(pid);
  const counts = (sql: string) => (db.prepare(sql).get(pid) as any).n;
  const contract = contractAmounts(db, pid);
  const invoiced = db.prepare(`SELECT coalesce(max(gross_cumulative),0) s FROM situations WHERE project_id=? AND status='approuvee'`).get(pid).s;
  const paid = db.prepare(`SELECT coalesce(sum(amount),0) s FROM payments WHERE project_id=? AND status='recu'`).get(pid).s;
  return {
    date, basis, updated_at: new Date().toISOString(),
    progress: prod.summary, contract, invoiced_cumulative: invoiced, paid_cumulative: paid,
    workforce_day: wf, last_report: lastReport ?? null,
    schedule: { finish: sched.project_finish, deadline: (sched as any).deadline, critical: sched.critical_ids.length, errors: sched.errors.length, warnings: sched.warnings.length },
    open: {
      issues: counts(`SELECT count(*) n FROM issues WHERE project_id=? AND status='ouvert'`),
      prices_unvalidated: counts(`SELECT count(*) n FROM prices WHERE project_id=? AND active=1 AND extraction_status<>'valide'`),
      prereq_refused: counts(`SELECT count(*) n FROM prerequisites WHERE project_id=? AND status IN ('refuse','a_resoumettre')`),
      prereq_waiting: counts(`SELECT count(*) n FROM prerequisites WHERE project_id=? AND status IN ('soumis','en_examen')`),
      nc_open: counts(`SELECT count(*) n FROM nonconformities WHERE project_id=? AND status<>'cloturee'`),
      safety_open: counts(`SELECT count(*) n FROM safety_incidents WHERE project_id=? AND status<>'clos'`),
      blockers: counts(`SELECT count(*) n FROM report_events e JOIN daily_reports r ON r.id=e.report_id WHERE r.project_id=? AND e.type='blocage' AND e.resolved=0`),
      quantities_to_control: counts(`SELECT count(*) n FROM quantity_entries WHERE project_id=? AND status='declaree'`),
      punch_open: counts(`SELECT count(*) n FROM punch_items WHERE project_id=? AND status<>'levee_acceptee'`),
    },
    alerts_prices: prod.rows.filter(r => r.alerts.length).slice(0, 15).map(r => ({ price_id: r.price_id, number: r.number, alerts: r.alerts })),
  };
}

export default async function analyticsRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const q = (req: any) => ({ date: isDate(req.query.date) ? req.query.date : today(), basis: basisOf(req.query.basis) });
  app.get('/api/p/:pid/dashboard', async (req) => { const ctx = projectCtx(req); const { date, basis } = q(req); return dashboard(db, ctx.pid, date, basis); });
  app.get('/api/p/:pid/production', async (req) => {
    const ctx = projectCtx(req); const { date, basis } = q(req); const qq = req.query as any;
    return productionTable(db, ctx.pid, { date, basis, lot_id: qq.lot_id ? Number(qq.lot_id) : undefined, location_id: qq.location_id ? Number(qq.location_id) : undefined });
  });
  app.get('/api/p/:pid/charts/scurve', async (req) => { const ctx = projectCtx(req); const qq = req.query as any; return sCurve(db, ctx.pid, basisOf(qq.basis), qq.lot_id ? Number(qq.lot_id) : undefined); });
  app.get('/api/p/:pid/charts/workforce', async (req) => { const ctx = projectCtx(req); const qq = req.query as any; return workforce(db, ctx.pid, isDate(qq.from) ? qq.from : undefined, isDate(qq.to) ? qq.to : undefined); });
  app.get('/api/p/:pid/charts/progress', async (req) => { const ctx = projectCtx(req); const { date, basis } = q(req); return progressByLotZone(db, ctx.pid, basis, date); });
  app.get('/api/p/:pid/charts/productivity', async (req) => { const ctx = projectCtx(req); return productivity(db, ctx.pid); });
  app.get('/api/p/:pid/charts/delays', async (req) => { const ctx = projectCtx(req); return delays(db, ctx.pid, q(req).date); });
  app.get('/api/p/:pid/charts/submissions', async (req) => { const ctx = projectCtx(req); return submissionsStats(db, ctx.pid, q(req).date); });
  app.get('/api/p/:pid/charts/purchasing', async (req) => { const ctx = projectCtx(req); return purchasingAlerts(db, ctx.pid, q(req).date); });
  app.get('/api/p/:pid/stock', async (req) => { const ctx = projectCtx(req); return stockStatus(db, ctx.pid, q(req).date); });
  app.get('/api/p/:pid/charts/evm', async (req) => { const ctx = projectCtx(req); const { date, basis } = q(req); return evm(db, ctx.pid, date, basis); });
  app.get('/api/p/:pid/charts/cash', async (req) => { const ctx = projectCtx(req); return cashForecast(db, ctx.pid); });
  app.get('/api/p/:pid/finance/overview', async (req) => { const ctx = projectCtx(req); const { date, basis } = q(req); return { contract: contractAmounts(db, ctx.pid), costs: costOverview(db, ctx.pid), evm: evm(db, ctx.pid, date, basis), cash: cashForecast(db, ctx.pid) }; });
  app.get('/api/p/:pid/optimisation/suggestions', async (req) => { const ctx = projectCtx(req); return suggestions(db, ctx.pid, q(req).date); });
}
