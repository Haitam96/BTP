import type { FastifyInstance, FastifyReply } from 'fastify';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { projectCtx } from '../lib/auth.js';
import { notFound } from '../lib/errors.js';
import { productionTable, type QtyBasis } from '../services/production.js';
import { runSchedule } from '../services/planning.js';
import { toDay, toIso } from '../domain/calendar.js';
import { workforce } from '../services/analytics.js';

const today = () => new Date().toISOString().slice(0, 10);
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
// Polices Unicode (accents, symboles) : Linux, puis Windows, puis macOS ; à défaut, Helvetica intégrée à PDFKit.
const WIN_FONTS = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts');
const FONT = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', path.join(WIN_FONTS, 'arial.ttf'), '/Library/Fonts/Arial.ttf'].find(f => fs.existsSync(f));
const FONT_B = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', path.join(WIN_FONTS, 'arialbd.ttf'), '/Library/Fonts/Arial Bold.ttf'].find(f => fs.existsSync(f));
const fmt = (n: number | null | undefined, d = 2) => n == null ? '—' : n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

async function sendXlsx(reply: FastifyReply, wb: ExcelJS.Workbook, name: string) {
  const buf = await wb.xlsx.writeBuffer();
  reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition', `attachment; filename="${name}"`);
  return reply.send(Buffer.from(buf));
}
function sheet(wb: ExcelJS.Workbook, name: string, cols: { header: string; key: string; width?: number; numFmt?: string }[], rows: any[], meta?: string[]) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  let start = 1;
  if (meta?.length) { for (const m of meta) ws.addRow([m]); ws.addRow([]); start = meta.length + 2; }
  ws.getRow(start).values = cols.map(c => c.header);
  ws.getRow(start).font = { bold: true }; ws.getRow(start).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7ECF3' } };
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.width ?? 14; if (c.numFmt) ws.getColumn(i + 1).numFmt = c.numFmt; });
  for (const r of rows) ws.addRow(cols.map(c => r[c.key] ?? null)); // null reste vide : absence ≠ zéro
  ws.views = [{ state: 'frozen', ySplit: start }];
  ws.autoFilter = { from: { row: start, column: 1 }, to: { row: start, column: cols.length } };
  return ws;
}

class Pdf {
  doc: PDFKit.PDFDocument;
  constructor(public title: string, public subtitle: string) {
    this.doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true, info: { Title: title } });
    if (FONT) this.doc.registerFont('R', FONT); if (FONT_B) this.doc.registerFont('B', FONT_B);
    this.font('B').fontSize(15).text(title); this.font('R').fontSize(9).fillColor('#555').text(subtitle).fillColor('#000').moveDown(0.6);
  }
  font(w: 'R' | 'B') { this.doc.font(w === 'B' ? (FONT_B ? 'B' : 'Helvetica-Bold') : (FONT ? 'R' : 'Helvetica')); return this.doc; }
  h(t: string) { this.ensure(40); this.doc.moveDown(0.4); this.font('B').fontSize(11).text(t); this.font('R').fontSize(8.5).moveDown(0.2); }
  p(t: string) { this.font('R').fontSize(8.5).text(t); }
  ensure(h: number) { if (this.doc.y + h > this.doc.page.height - 50) this.doc.addPage(); }
  table(cols: { h: string; w: number; k: string; align?: 'left' | 'right' }[], rows: any[]) {
    const d = this.doc; const x0 = d.page.margins.left; const total = d.page.width - d.page.margins.left - d.page.margins.right;
    const ws = cols.map(c => c.w * total);
    const drawRow = (vals: string[], bold: boolean, fill?: string) => {
      this.font(bold ? 'B' : 'R').fontSize(7.5);
      const hgt = Math.max(...vals.map((v, i) => d.heightOfString(v, { width: ws[i] - 4 }))) + 4;
      this.ensure(hgt + 2);
      const y = d.y;
      if (fill) d.rect(x0, y, total, hgt).fill(fill).fillColor('#000');
      let x = x0;
      vals.forEach((v, i) => { d.text(v, x + 2, y + 2, { width: ws[i] - 4, align: cols[i].align ?? 'left' }); x += ws[i]; });
      d.moveTo(x0, y + hgt).lineTo(x0 + total, y + hgt).strokeColor('#ccc').lineWidth(0.5).stroke();
      d.x = x0; d.y = y + hgt;
    };
    drawRow(cols.map(c => c.h), true, '#e7ecf3');
    if (!rows.length) { this.p('Aucune donnée.'); return; }
    for (const r of rows) drawRow(cols.map(c => String(r[c.k] ?? '—')), false);
    d.moveDown(0.3);
  }
  async send(reply: FastifyReply, name: string) {
    const d = this.doc; const range = d.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) { d.switchToPage(i); this.font('R').fontSize(7).fillColor('#777').text(`${this.title} — page ${i + 1}/${range.count} — édité le ${new Date().toLocaleString('fr-FR')}`, 36, d.page.height - 30, { lineBreak: false }); }
    const chunks: Buffer[] = []; d.on('data', c => chunks.push(c));
    const done = new Promise<void>(r => d.on('end', () => r())); d.end(); await done;
    reply.header('Content-Type', 'application/pdf').header('Content-Disposition', `attachment; filename="${name}"`);
    return reply.send(Buffer.concat(chunks));
  }
}

export default async function exportRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const proj = (pid: number) => db.prepare('SELECT * FROM projects WHERE id=?').get(pid) as any;
  const tag = (p: any) => (p.is_demo ? ' [DÉMONSTRATION — DONNÉES FICTIVES]' : '');

  app.get('/api/p/:pid/exports/production.xlsx', async (req, reply) => {
    const ctx = projectCtx(req); const q = req.query as any; const date = isDate(q.date) ? q.date : today(); const basis = (q.basis ?? 'declaree') as QtyBasis;
    const t = productionTable(db, ctx.pid, { date, basis }); const p = proj(ctx.pid);
    const wb = new ExcelJS.Workbook(); wb.creator = 'Pilotage chantier';
    sheet(wb, 'Production par prix', [
      { header: 'Lot', key: 'lot', width: 18 }, { header: 'N° prix', key: 'number', width: 10 }, { header: 'Désignation', key: 'designation', width: 45 }, { header: 'Unité', key: 'unit', width: 7 },
      { header: 'Qté initiale', key: 'initial_qty', numFmt: '#,##0.00' }, { header: 'Variation approuvée', key: 'approved_variation', numFmt: '#,##0.00' }, { header: 'Qté révisée', key: 'revised_qty', numFmt: '#,##0.00' },
      { header: 'Prévue à date', key: 'planned_to_date', numFmt: '#,##0.00' }, { header: 'Réalisée jour', key: 'day_qty', numFmt: '#,##0.00' }, { header: 'Déclarée cumulée', key: 'declared_qty', numFmt: '#,##0.00' },
      { header: 'Acceptée', key: 'accepted_qty', numFmt: '#,##0.00' }, { header: 'Reste', key: 'remaining_qty', numFmt: '#,##0.00' }, { header: 'Avancement', key: 'progress', numFmt: '0.0%' },
      { header: 'PU', key: 'unit_price', numFmt: '#,##0.00' }, { header: 'Valeur réalisée', key: 'value_realized', numFmt: '#,##0.00' }, { header: 'Montant attaché', key: 'attached_amount', numFmt: '#,##0.00' },
      { header: 'Montant facturé', key: 'invoiced_amount', numFmt: '#,##0.00' }, { header: 'Heures', key: 'hours', numFmt: '#,##0.0' }, { header: 'Productivité (u/h)', key: 'productivity', numFmt: '0.000' },
      { header: 'Début prévu', key: 'planned_start' }, { header: 'Fin prévue', key: 'planned_finish' }, { header: 'Écart (j ouvrés)', key: 'delay_days' },
      { header: 'Fiches', key: 'docs_state', width: 18 }, { header: 'Appro.', key: 'procurement_state', width: 18 }, { header: 'Blocages', key: 'blockers_t', width: 30 }, { header: 'Alertes', key: 'alerts_t', width: 40 },
    ], t.rows.map(r => ({ ...r, blockers_t: r.blockers.join(' ; '), alerts_t: r.alerts.join(' ; ') })),
    [`${p.name}${tag(p)}`, `Arrêté au ${date} — base de quantité : ${basis}`, t.summary.method, `Avancement global : ${t.summary.global_progress == null ? 'non calculable' : (t.summary.global_progress * 100).toFixed(1) + ' %'} (couverture ${t.summary.coverage == null ? '—' : (t.summary.coverage * 100).toFixed(0) + ' %'})`, 'Cellule vide = donnée absente (jamais zéro).']);
    return sendXlsx(reply, wb, `production_${date}.xlsx`);
  });

  app.get('/api/p/:pid/exports/prices.xlsx', async (req, reply) => {
    const ctx = projectCtx(req); const p = proj(ctx.pid);
    const rows = db.prepare('SELECT p.*, l.code lot_code FROM prices p LEFT JOIN lots l ON l.id=p.lot_id WHERE p.project_id=? ORDER BY p.lot_id, p.id').all(ctx.pid);
    const wb = new ExcelJS.Workbook();
    const ws = sheet(wb, 'Bordereau', [
      { header: 'Lot', key: 'lot_code' }, { header: 'N° prix', key: 'number' }, { header: 'Désignation', key: 'designation', width: 60 }, { header: 'Unité', key: 'unit' }, { header: 'Nature', key: 'price_kind' },
      { header: 'Qté contractuelle', key: 'contract_qty', numFmt: '#,##0.00' }, { header: 'Source qté', key: 'contract_qty_source', width: 30 }, { header: 'PU', key: 'unit_price', numFmt: '#,##0.00' }, { header: 'Devise', key: 'currency' }, { header: 'HT/TTC', key: 'tax_regime' },
      { header: 'Origine', key: 'origin' }, { header: 'Statut', key: 'extraction_status' }, { header: 'Confiance', key: 'confidence' }, { header: 'Source', key: 'source_location', width: 40 }, { header: 'Extrait', key: 'source_excerpt', width: 50 },
    ], rows, [`${p.name}${tag(p)} — référentiel des prix exporté le ${today()}`]);
    ws.getColumn(2).numFmt = '@'; // numéro de prix en texte
    return sendXlsx(reply, wb, 'bordereau_prix.xlsx');
  });

  app.get('/api/p/:pid/exports/schedule.xlsx', async (req, reply) => {
    const ctx = projectCtx(req); const p = proj(ctx.pid); const s = runSchedule(db, ctx.pid);
    const tasks = db.prepare('SELECT t.*, l.code lot, z.code zone FROM tasks t LEFT JOIN lots l ON l.id=t.lot_id LEFT JOIN locations z ON z.id=t.location_id WHERE t.project_id=? ORDER BY t.sort_order, t.id').all(ctx.pid) as any[];
    const wb = new ExcelJS.Workbook();
    sheet(wb, 'Planning', [{ header: 'WBS', key: 'wbs' }, { header: 'Tâche', key: 'name', width: 40 }, { header: 'Lot', key: 'lot' }, { header: 'Zone', key: 'zone' }, { header: 'Durée (j)', key: 'duration_days' },
      { header: 'Début au plus tôt', key: 'es' }, { header: 'Fin', key: 'finish' }, { header: 'Début au plus tard', key: 'ls' }, { header: 'Marge totale (j)', key: 'tf' }, { header: 'Critique', key: 'crit' }, { header: 'Début réel', key: 'actual_start' }, { header: 'Fin réelle', key: 'actual_finish' }, { header: 'Responsable', key: 'responsible' }],
      tasks.map(t => ({ ...t, es: s.tasks[t.id]?.es, finish: s.tasks[t.id]?.finish, ls: s.tasks[t.id]?.ls, tf: s.tasks[t.id]?.total_float, crit: s.tasks[t.id]?.critical ? 'oui' : '' })),
      [`${p.name}${tag(p)}`, `Fin calculée : ${s.project_finish ?? 'non calculable'} — ${s.method}`, ...s.errors.map(e => `ERREUR : ${e.message}`)]);
    return sendXlsx(reply, wb, 'planning.xlsx');
  });

  app.get('/api/p/:pid/exports/situation/:id/:ext', async (req, reply) => {
    const ctx = projectCtx(req); const { id, ext } = req.params as any; const p = proj(ctx.pid);
    const s = db.prepare('SELECT * FROM situations WHERE id=? AND project_id=?').get(Number(id), ctx.pid) as any; if (!s) throw notFound();
    const lines = db.prepare('SELECT * FROM situation_lines WHERE situation_id=? ORDER BY id').all(s.id) as any[];
    const ded = JSON.parse(s.deductions || '[]'); const snap = JSON.parse(s.params_snapshot || '{}');
    const status = s.status === 'approuvee' ? 'APPROUVÉE' : s.status.toUpperCase() + ' — document de travail';
    const revLines: string[] = (snap.revision?.items ?? []).map((r: any) => r.amount == null ? `Révision — ${r.label} : non calculée (index manquant)` : `+ Révision — ${r.label} : ${fmt(r.amount)} (base ${fmt(r.base)} × (K − 1), K = ${r.k}, mois ${r.month} ; source : ${r.source ?? '—'})`);
    if (snap.revision?.total != null) revLines.push(`Montant révisé de la période : ${fmt(snap.base_period)}`);
    if (ext === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      sheet(wb, `Situation ${s.number}`, [{ header: 'N° prix', key: 'price_number' }, { header: 'Désignation', key: 'designation', width: 50 }, { header: 'Unité', key: 'unit' }, { header: 'PU', key: 'unit_price', numFmt: '#,##0.00' },
        { header: 'Qté cumulée', key: 'cumulative_qty', numFmt: '#,##0.00' }, { header: 'Qté précédente', key: 'previous_qty', numFmt: '#,##0.00' }, { header: 'Qté période', key: 'period_qty', numFmt: '#,##0.00' }, { header: '% forfait', key: 'cumulative_pct' },
        { header: 'Montant cumulé', key: 'amount_cumulative', numFmt: '#,##0.00' }, { header: 'Montant précédent', key: 'amount_previous', numFmt: '#,##0.00' }, { header: 'Montant période', key: 'amount_period', numFmt: '#,##0.00' }],
        lines, [`${p.name}${tag(p)}`, `Situation n°${s.number} v${s.version} arrêtée au ${s.period_end} — ${status}`, `Brut cumulé ${fmt(s.gross_cumulative)} ; période ${fmt(s.gross_period)} ; net période ${fmt(s.net_period)} ${p.currency}`,
          ...revLines, ...ded.map((d: any) => `${d.label} : ${fmt(d.amount)} (base : ${d.base}; source : ${d.source ?? '—'})`), ...(snap.not_calculated ?? []).map((x: string) => `Non calculé : ${x}`)]);
      return sendXlsx(reply, wb, `situation_${s.number}_v${s.version}.xlsx`);
    }
    const pdf = new Pdf(`Situation de travaux n°${s.number} (v${s.version})${p.is_demo ? ' — DÉMONSTRATION' : ''}`, `${p.name} — arrêtée au ${s.period_end} — ${status}`);
    pdf.table([{ h: 'N°', k: 'price_number', w: 0.08 }, { h: 'Désignation', k: 'designation', w: 0.34 }, { h: 'U', k: 'unit', w: 0.05 }, { h: 'PU', k: 'pu', w: 0.1, align: 'right' }, { h: 'Cumul', k: 'cq', w: 0.1, align: 'right' }, { h: 'Préc.', k: 'pq', w: 0.1, align: 'right' }, { h: 'Montant cumulé', k: 'ac', w: 0.12, align: 'right' }, { h: 'Période', k: 'ap', w: 0.11, align: 'right' }],
      lines.map(l => ({ ...l, pu: fmt(l.unit_price), cq: l.cumulative_pct != null ? `${l.cumulative_pct} %` : fmt(l.cumulative_qty), pq: fmt(l.previous_qty), ac: fmt(l.amount_cumulative), ap: fmt(l.amount_period) })));
    pdf.h('Récapitulatif');
    pdf.p(`Montant brut cumulé : ${fmt(s.gross_cumulative)} ${p.currency}\nMontant brut précédent : ${fmt(s.gross_previous)}\nMontant brut de la période : ${fmt(s.gross_period)}`);
    for (const l of revLines) pdf.p(l);
    for (const d of ded) pdf.p(`− ${d.label} : ${fmt(d.amount)} (base : ${d.base} ; source : ${d.source ?? '—'})`);
    if (snap.tva) pdf.p(`+ ${snap.tva.label} : ${fmt(snap.tva.amount)} (source : ${snap.tva.source ?? '—'})`);
    pdf.p(`Net de la période : ${fmt(s.net_period)} ${p.currency}`);
    pdf.h('Éléments non calculés / à valider'); for (const x of snap.not_calculated ?? []) pdf.p(`• ${x}`); if (snap.order_note) pdf.p(snap.order_note);
    if (snap.excluded?.length) { pdf.h('Exclus de la facturation'); for (const e of snap.excluded) pdf.p(`• ${e.number} — ${e.designation} : ${e.reason}`); }
    if (snap.alerts?.length) { pdf.h('Alertes'); for (const a of snap.alerts) pdf.p(`• ${a}`); }
    pdf.p('\nDocument généré à partir des attachements contradictoires validés. Il ne remplace pas les visas des intervenants habilités.');
    return pdf.send(reply, `situation_${s.number}_v${s.version}.pdf`);
  });

  app.get('/api/p/:pid/exports/report-daily.pdf', async (req, reply) => {
    const ctx = projectCtx(req); const q = req.query as any; const date = isDate(q.date) ? q.date : today(); const p = proj(ctx.pid);
    const r = db.prepare('SELECT r.*, u.name author FROM daily_reports r LEFT JOIN users u ON u.id=r.author_id WHERE r.project_id=? AND r.date=?').get(ctx.pid, date) as any;
    const pdf = new Pdf(`Rapport journalier du ${date}${p.is_demo ? ' — DÉMONSTRATION (données fictives)' : ''}`, `${p.name} — ${r ? `journal ${r.status}, rédigé par ${r.author ?? '—'}` : 'aucun journal saisi pour cette date'}`);
    if (r) {
      pdf.p(`Météo : ${r.weather ?? '—'} ${r.temperature ? `(${r.temperature})` : ''} — effets : ${r.weather_effect ?? '—'}`);
      if (r.notes) pdf.p(`Observations : ${r.notes}`);
      const wf = db.prepare(`SELECT coalesce(c.name,'—') company, coalesce(a.trade,w.trade,'—') trade, sum(CASE WHEN a.present=1 THEN a.headcount END) head, sum((a.hours_normal)*a.headcount) hn, sum(a.hours_overtime*a.headcount) ho, sum(a.unproductive_hours*a.headcount) hu, group_concat(DISTINCT a.unproductive_reason) ur, sum(CASE WHEN a.present=0 THEN 1 ELSE 0 END) abs
        FROM attendance a LEFT JOIN workers w ON w.id=a.worker_id LEFT JOIN companies c ON c.id=coalesce(a.company_id,w.company_id) WHERE a.report_id=? GROUP BY 1,2`).all(r.id) as any[];
      pdf.h('Effectifs'); pdf.table([{ h: 'Entreprise', k: 'company', w: 0.22 }, { h: 'Métier', k: 'trade', w: 0.18 }, { h: 'Présents', k: 'head', w: 0.1, align: 'right' }, { h: 'Absents', k: 'abs', w: 0.08, align: 'right' }, { h: 'H normales', k: 'hn', w: 0.1, align: 'right' }, { h: 'H sup.', k: 'ho', w: 0.08, align: 'right' }, { h: 'H improd.', k: 'hu', w: 0.09, align: 'right' }, { h: 'Motif', k: 'ur', w: 0.15 }], wf);
      const qs = db.prepare(`SELECT q.*, p.number, p.designation, l.code loc FROM quantity_entries q JOIN prices p ON p.id=q.price_id LEFT JOIN locations l ON l.id=q.location_id WHERE q.project_id=? AND q.date=?`).all(ctx.pid, date) as any[];
      pdf.h('Quantités du jour'); pdf.table([{ h: 'Prix', k: 'number', w: 0.08 }, { h: 'Désignation', k: 'designation', w: 0.4 }, { h: 'Zone', k: 'loc', w: 0.1 }, { h: 'Qté', k: 'qq', w: 0.12, align: 'right' }, { h: 'Statut', k: 'status', w: 0.12 }, { h: 'Reprise', k: 'rw', w: 0.08 }, { h: 'Obs.', k: 'notes', w: 0.1 }], qs.map(x => ({ ...x, qq: `${fmt(x.quantity)} ${x.unit ?? ''}`, rw: x.is_rework ? 'oui' : '' })));
      const ev = db.prepare('SELECT * FROM report_events WHERE report_id=?').all(r.id) as any[];
      pdf.h('Événements, blocages, contrôles'); pdf.table([{ h: 'Type', k: 'type', w: 0.12 }, { h: 'Description', k: 'description', w: 0.58 }, { h: 'Responsable', k: 'responsible', w: 0.18 }, { h: 'Résolu', k: 'res', w: 0.12 }], ev.map(e => ({ ...e, res: e.resolved ? 'oui' : 'non' })));
      const eq = db.prepare('SELECT re.*, e.name FROM report_equipment re LEFT JOIN equipment e ON e.id=re.equipment_id WHERE report_id=?').all(r.id) as any[];
      pdf.h('Matériels'); pdf.table([{ h: 'Matériel', k: 'n', w: 0.4 }, { h: 'H marche', k: 'hours_worked', w: 0.15, align: 'right' }, { h: 'H arrêt', k: 'hours_idle', w: 0.15, align: 'right' }, { h: 'Motif', k: 'idle_reason', w: 0.3 }], eq.map(e => ({ ...e, n: e.name ?? e.label })));
      const ph = db.prepare(`SELECT file_name, taken_at, caption FROM files WHERE project_id=? AND entity_type='daily_reports' AND entity_id=?`).all(ctx.pid, r.id) as any[];
      if (ph.length) { pdf.h('Photos jointes'); for (const f of ph) pdf.p(`• ${f.file_name} — ${f.taken_at ?? 'date non renseignée'} ${f.caption ?? ''}`); }
    }
    const actions = db.prepare(`SELECT * FROM actions WHERE project_id=? AND status IN ('proposee','decidee','en_cours') ORDER BY priority, due_date LIMIT 30`).all(ctx.pid) as any[];
    pdf.h('Actions et décisions en cours'); pdf.table([{ h: 'P', k: 'priority', w: 0.05 }, { h: 'Problème', k: 'problem', w: 0.4 }, { h: 'Décision', k: 'decision', w: 0.25 }, { h: 'Responsable', k: 'responsible', w: 0.15 }, { h: 'Échéance', k: 'due_date', w: 0.15 }], actions);
    pdf.p('\nLes photos et heures saisies ne valent pas réception des travaux.');
    return pdf.send(reply, `rapport_journalier_${date}.pdf`);
  });

  app.get('/api/p/:pid/exports/report-weekly.pdf', async (req, reply) => {
    const ctx = projectCtx(req); const q = req.query as any; const p = proj(ctx.pid);
    const end = isDate(q.date) ? q.date : today(); const start = toIso(toDay(end) - 6);
    const pdf = new Pdf(`Rapport hebdomadaire du ${start} au ${end}${p.is_demo ? ' — DÉMONSTRATION (données fictives)' : ''}`, p.name);
    const t = productionTable(db, ctx.pid, { date: end, basis: 'declaree' });
    pdf.h('Synthèse');
    pdf.p(`Avancement global (pondéré par montants) : ${t.summary.global_progress == null ? 'non calculable' : (t.summary.global_progress * 100).toFixed(1) + ' %'} — couverture ${t.summary.coverage == null ? '—' : (t.summary.coverage * 100).toFixed(0) + ' %'} des montants`);
    pdf.p(`Valeur de production cumulée : ${fmt(t.summary.value_realized)} ${p.currency} (valeur contractuelle, distincte des coûts et des sommes exigibles)`);
    const s = runSchedule(db, ctx.pid);
    pdf.p(`Fin calculée : ${s.project_finish ?? 'non calculable'} ; délai contractuel : ${(s as any).deadline ?? 'non renseigné'} ; tâches critiques : ${s.critical_ids.length}`);
    const wf = workforce(db, ctx.pid, start, end);
    pdf.h('Effectifs par jour'); pdf.table([{ h: 'Date', k: 'date', w: 0.2 }, { h: 'Effectif présent', k: 'headcount', w: 0.2, align: 'right' }, { h: 'H normales', k: 'hn', w: 0.2, align: 'right' }, { h: 'H sup.', k: 'ho', w: 0.2, align: 'right' }, { h: 'H improductives', k: 'hu', w: 0.2, align: 'right' }], wf.by_day as any[]);
    const week = db.prepare(`SELECT p.number, p.designation, p.unit, sum(q.quantity) qty FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.project_id=? AND q.date BETWEEN ? AND ? AND q.is_rework=0 AND q.status<>'refusee' GROUP BY p.id ORDER BY p.id`).all(ctx.pid, start, end) as any[];
    pdf.h('Production de la semaine (déclarée)'); pdf.table([{ h: 'Prix', k: 'number', w: 0.1 }, { h: 'Désignation', k: 'designation', w: 0.6 }, { h: 'Qté', k: 'qq', w: 0.3, align: 'right' }], week.map(w => ({ ...w, qq: `${fmt(w.qty)} ${w.unit ?? ''}` })));
    pdf.h('Prix en alerte'); pdf.table([{ h: 'Prix', k: 'number', w: 0.12 }, { h: 'Alertes', k: 'a', w: 0.88 }], t.rows.filter(r => r.alerts.length).map(r => ({ number: r.number, a: r.alerts.join(' ; ') })));
    const prq = db.prepare(`SELECT p.title, p.status, p.responsible, p.due_response, t.name task FROM prerequisites p JOIN tasks t ON t.id=p.task_id WHERE p.project_id=? AND p.status NOT IN ('accepte','sans_objet') ORDER BY p.due_response`).all(ctx.pid) as any[];
    pdf.h('Préparation : documents et prérequis ouverts'); pdf.table([{ h: 'Prérequis', k: 'title', w: 0.35 }, { h: 'Tâche', k: 'task', w: 0.25 }, { h: 'Statut', k: 'status', w: 0.15 }, { h: 'Réponse attendue', k: 'due_response', w: 0.12 }, { h: 'Resp.', k: 'responsible', w: 0.13 }], prq);
    const nc = db.prepare(`SELECT title, severity, status, responsible, due_date FROM nonconformities WHERE project_id=? AND status<>'cloturee'`).all(ctx.pid) as any[];
    pdf.h('Non-conformités ouvertes'); pdf.table([{ h: 'NC', k: 'title', w: 0.45 }, { h: 'Gravité', k: 'severity', w: 0.12 }, { h: 'Statut', k: 'status', w: 0.15 }, { h: 'Resp.', k: 'responsible', w: 0.15 }, { h: 'Échéance', k: 'due_date', w: 0.13 }], nc);
    const actions = db.prepare(`SELECT * FROM actions WHERE project_id=? AND status IN ('proposee','decidee','en_cours') ORDER BY priority, due_date`).all(ctx.pid) as any[];
    pdf.h('Décisions et actions (pour la réunion)'); pdf.table([{ h: 'P', k: 'priority', w: 0.05 }, { h: 'Problème', k: 'problem', w: 0.35 }, { h: 'Options / décision', k: 'od', w: 0.3 }, { h: 'Responsable', k: 'responsible', w: 0.15 }, { h: 'Échéance', k: 'due_date', w: 0.15 }], actions.map(a => ({ ...a, od: a.decision ?? a.options })));
    return pdf.send(reply, `rapport_hebdo_${end}.pdf`);
  });
}
