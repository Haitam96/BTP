import type { DB } from '../lib/db.js';
import { round2 } from '../domain/numbers.js';
import { lumpSumAmount, revisedQty } from './production.js';
import { bad, conflict } from '../lib/errors.js';
import { periodRevision } from './complements.js';

export function validatedParams(db: DB, pid: number): Record<string, { value: number; source: string | null }> {
  const rows = db.prepare(`SELECT fp.*, c.article FROM finance_params fp LEFT JOIN clauses c ON c.id=fp.clause_id WHERE fp.project_id=? AND fp.status='valide'`).all(pid) as any[];
  return Object.fromEntries(rows.map(r => [r.key, { value: r.value, source: r.source_reference ?? (r.article ? `Art. ${r.article}` : null) }]));
}

/** Calcule (sans enregistrer) les lignes d'une situation arrêtée à periodEnd. */
export function computeSituation(db: DB, pid: number, periodEnd: string) {
  const prices = db.prepare('SELECT * FROM prices WHERE project_id=? AND active=1 ORDER BY lot_id, id').all(pid) as any[];
  const lastApproved = db.prepare(`SELECT * FROM situations WHERE project_id=? AND status='approuvee' ORDER BY number DESC, version DESC LIMIT 1`).get(pid) as any;
  if (lastApproved && lastApproved.period_end > periodEnd) throw bad(`Date d'arrêt antérieure à la dernière situation approuvée (${lastApproved.period_end})`);
  const prevLines = new Map<number, any>(lastApproved ? (db.prepare('SELECT * FROM situation_lines WHERE situation_id=?').all(lastApproved.id) as any[]).map(l => [l.price_id, l]) : []);
  const lines: any[] = []; const excluded: any[] = []; const alerts: string[] = [];
  for (const p of prices) {
    const prev = prevLines.get(p.id);
    let cumQty: number | null = null, cumPct: number | null = null, amountCum: number | null = null;
    if (p.price_kind === 'forfait') {
      cumPct = (db.prepare(`SELECT coalesce(sum(pct),0) s FROM price_milestones WHERE price_id=? AND status='accepte' AND (achieved_at IS NULL OR achieved_at<=?)`).get(p.id, periodEnd) as any).s;
      const la = lumpSumAmount(p);
      amountCum = la.amount != null ? round2(la.amount * cumPct! / 100) : null;
      if (cumPct! > 0 && la.amount == null) alerts.push(`${p.number} : ${la.note}`);
    } else {
      cumQty = (db.prepare(`SELECT coalesce(sum(q.quantity),0) s FROM quantity_entries q JOIN attachments a ON a.id=q.attachment_id
        WHERE q.price_id=? AND q.status='acceptee' AND q.is_rework=0 AND a.status='contradictoire_valide' AND a.period_end<=?`).get(p.id, periodEnd) as any).s;
      amountCum = p.unit_price != null ? round2(cumQty! * p.unit_price) : null;
      const { revised } = revisedQty(db, p.id, p.contract_qty);
      if (revised != null && cumQty! > revised + 1e-9) alerts.push(`${p.number} : quantité cumulée ${cumQty} > quantité révisée ${revised} (dépassement à justifier ou avenant)`);
      if (cumQty! > 0 && p.unit_price == null) alerts.push(`${p.number} : prix unitaire absent — ligne non valorisée`);
    }
    const hasActivity = (cumQty ?? 0) > 0 || (cumPct ?? 0) > 0 || prev;
    if (!hasActivity) continue;
    if (p.origin === 'supplementaire_non_approuve') { excluded.push({ number: p.number, designation: p.designation, qty: cumQty, reason: 'Travaux supplémentaires non approuvés : non facturables' }); continue; }
    const prevQty = prev?.cumulative_qty ?? 0; const prevAmt = prev?.amount_cumulative ?? 0;
    const line = {
      price_id: p.id, price_number: p.number, designation: p.designation, unit: p.unit, unit_price: p.unit_price,
      cumulative_qty: cumQty, previous_qty: cumQty == null ? null : prevQty, period_qty: cumQty == null ? null : round2(cumQty - prevQty),
      cumulative_pct: cumPct, amount_cumulative: amountCum, amount_previous: prevAmt,
      amount_period: amountCum == null ? null : round2(amountCum - prevAmt), origin: p.origin,
    };
    if (line.amount_period != null && line.amount_period < 0) alerts.push(`${p.number} : montant de période négatif (correction)`);
    lines.push(line);
  }
  const grossCum = round2(lines.reduce((s, l) => s + (l.amount_cumulative ?? 0), 0));
  const grossPrev = round2(lines.reduce((s, l) => s + (l.amount_previous ?? 0), 0));
  const grossPeriod = round2(grossCum - grossPrev);
  const params = validatedParams(db, pid);
  const proj = db.prepare('SELECT price_tax_regime, currency FROM projects WHERE id=?').get(pid) as any;
  const notCalculated: string[] = [];
  // Révision des prix : seulement avec une formule validée et tous les index du mois saisis.
  const revision = periodRevision(db, pid, periodEnd, lines);
  if (!revision) notCalculated.push('Révision des prix : aucune formule validée (prix fermes, ou formule à saisir et valider)');
  else {
    if (!revision.complete) notCalculated.push(`Révision des prix non calculée : index manquant(s) — ${revision.missing.join(' ; ')}`);
    if (revision.not_revised.length) notCalculated.push(`Révision : aucune formule pour les prix ${revision.not_revised.join(', ')}`);
  }
  const base = round2(grossPeriod + (revision?.total ?? 0));
  const baseLabel = revision?.total != null ? 'montant de la période révisé' : 'montant brut de la période';
  const deductions: any[] = []; let net = base;
  const contractTotal = contractAmounts(db, pid).revised_total;
  if (params.retenue_garantie_pct) {
    let rg = round2(base * params.retenue_garantie_pct.value / 100);
    if (params.retenue_garantie_plafond_pct && contractTotal) {
      const cap = contractTotal * params.retenue_garantie_plafond_pct.value / 100;
      const already = (db.prepare(`SELECT deductions FROM situations WHERE project_id=? AND status='approuvee'`).all(pid) as any[])
        .reduce((s, x) => s + (JSON.parse(x.deductions || '[]').find((d: any) => d.key === 'retenue_garantie')?.amount ?? 0), 0);
      rg = Math.max(0, Math.min(rg, round2(cap - already)));
    }
    deductions.push({ key: 'retenue_garantie', label: `Retenue de garantie ${params.retenue_garantie_pct.value} %`, base: `${baseLabel} (${proj.price_tax_regime ?? 'régime non précisé'})`, amount: rg, source: params.retenue_garantie_pct.source });
    net -= rg;
  } else notCalculated.push('Retenue de garantie : paramètre non validé');
  if (params.avance_pct && params.avance_recuperation_pct) {
    const rec = round2(base * params.avance_recuperation_pct.value / 100);
    deductions.push({ key: 'recuperation_avance', label: `Récupération de l'avance ${params.avance_recuperation_pct.value} %`, base: baseLabel, amount: rec, source: params.avance_recuperation_pct.source });
    net -= rec;
  } else notCalculated.push('Avance / récupération : paramètres non validés');
  let tva: any = null;
  if (proj.price_tax_regime === 'HT' && params.tva_pct) { tva = { label: `TVA ${params.tva_pct.value} %`, amount: round2(base * params.tva_pct.value / 100), source: params.tva_pct.source }; }
  else if (proj.price_tax_regime !== 'TTC') notCalculated.push('TVA : régime des prix ou taux non validé');
  // Pénalités : seules les décisions référencées, non encore déduites, datées au plus tard à l'arrêté.
  const pens = db.prepare(`SELECT * FROM penalties WHERE project_id=? AND status='decidee' AND situation_id IS NULL AND decision_date<=? ORDER BY id`).all(pid, periodEnd) as any[];
  if (pens.length) {
    const amt = round2(pens.reduce((s, p) => s + p.amount, 0));
    deductions.push({ key: 'penalites', label: `Pénalités décidées (${pens.length})`, base: 'décisions du maître d\'ouvrage', amount: amt, source: pens.map(p => p.decision_reference).join(' ; '), penalty_ids: pens.map(p => p.id) });
    net -= amt;
  } else notCalculated.push('Pénalités : aucune décision de pénalité à déduire (un constat seul n\'est jamais déduit)');
  return {
    period_end: periodEnd, previous_situation: lastApproved ? { id: lastApproved.id, number: lastApproved.number } : null,
    lines, excluded, alerts, gross_cumulative: grossCum, gross_previous: grossPrev, gross_period: grossPeriod,
    revision, base_period: base,
    deductions, tva, net_period: round2(net + (tva?.amount ?? 0)), not_calculated: notCalculated, params, currency: proj.currency,
    order_note: `Ordre de calcul retenu (à confirmer selon CPS) : brut période${revision ? ' + révision des prix' : ''} − retenues validées − pénalités décidées + TVA (sur le montant ${revision ? 'révisé' : 'brut'}) si prix HT et taux validé.`,
  };
}

export function generateSituation(db: DB, pid: number, periodEnd: string, userId: number) {
  const c = computeSituation(db, pid, periodEnd);
  const lastNum = (db.prepare(`SELECT coalesce(max(number),0) n FROM situations WHERE project_id=? AND status='approuvee'`).get(pid) as any).n;
  const number = lastNum + 1;
  const prevDraft = db.prepare(`SELECT max(version) v FROM situations WHERE project_id=? AND number=?`).get(pid, number) as any;
  db.prepare(`UPDATE situations SET status='annulee' WHERE project_id=? AND number=? AND status IN ('brouillon','soumise')`).run(pid, number);
  const version = (prevDraft?.v ?? 0) + 1;
  const info = db.prepare(`INSERT INTO situations(project_id,number,period_end,status,version,gross_cumulative,gross_previous,gross_period,deductions,net_period,params_snapshot) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(pid, number, periodEnd, 'brouillon', version, c.gross_cumulative, c.gross_previous, c.gross_period, JSON.stringify(c.deductions), c.net_period, JSON.stringify({ params: c.params, tva: c.tva, revision: c.revision, base_period: c.base_period, not_calculated: c.not_calculated, excluded: c.excluded, alerts: c.alerts, order_note: c.order_note }));
  const sid = Number(info.lastInsertRowid);
  const ins = db.prepare(`INSERT INTO situation_lines(situation_id,price_id,price_number,designation,unit,unit_price,cumulative_qty,previous_qty,period_qty,cumulative_pct,amount_cumulative,amount_previous,amount_period,origin) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const l of c.lines) ins.run(sid, l.price_id, l.price_number, l.designation, l.unit, l.unit_price, l.cumulative_qty, l.previous_qty, l.period_qty, l.cumulative_pct, l.amount_cumulative, l.amount_previous, l.amount_period, l.origin);
  void userId;
  return { id: sid, number, version, ...c };
}

export function approveSituation(db: DB, pid: number, sid: number, userId: number) {
  const s = db.prepare('SELECT * FROM situations WHERE id=? AND project_id=?').get(sid, pid) as any;
  if (!s) throw bad('Situation introuvable');
  if (s.status !== 'soumise') throw conflict('Seule une situation soumise peut être approuvée');
  const later = db.prepare(`SELECT 1 FROM situations WHERE project_id=? AND status='approuvee' AND number>=?`).get(pid, s.number);
  if (later) throw conflict('Une situation de même numéro ou postérieure est déjà approuvée');
  // Contrôle : le cumul recalculé doit être identique au brouillon (aucune donnée modifiée depuis)
  const c = computeSituation(db, pid, s.period_end);
  if (Math.abs(c.gross_cumulative - s.gross_cumulative) > 0.01 || Math.abs(c.net_period - s.net_period) > 0.01) throw conflict('Les données ont changé depuis la génération (quantités, index, pénalités ou paramètres) : régénérez la situation avant approbation.');
  db.prepare(`UPDATE situations SET status='approuvee', approved_by=?, approved_at=datetime('now') WHERE id=?`).run(userId, sid);
  const penIds: number[] = c.deductions.find((d: any) => d.key === 'penalites')?.penalty_ids ?? [];
  for (const id of penIds) db.prepare('UPDATE penalties SET situation_id=? WHERE id=? AND situation_id IS NULL').run(sid, id);
  db.prepare(`UPDATE price_milestones SET situation_id=? WHERE status='accepte' AND situation_id IS NULL AND price_id IN (SELECT price_id FROM situation_lines WHERE situation_id=?)`).run(sid, sid);
}

export function contractAmounts(db: DB, pid: number) {
  const prices = db.prepare('SELECT * FROM prices WHERE project_id=? AND active=1').all(pid) as any[];
  let initial = 0, revised = 0, missing = 0, suppNotApproved = 0, avenant = 0;
  for (const p of prices) {
    const amt = p.price_kind === 'forfait' ? lumpSumAmount(p).amount : (p.contract_qty != null && p.unit_price != null ? p.contract_qty * p.unit_price : null);
    const { revised: rq } = revisedQty(db, p.id, p.contract_qty);
    const ramt = p.price_kind === 'forfait' ? amt : (rq != null && p.unit_price != null ? rq * p.unit_price : null);
    if (p.origin === 'supplementaire_non_approuve') { suppNotApproved += ramt ?? 0; continue; }
    if (amt == null && ramt == null) { missing++; continue; }
    if (p.origin === 'marche') initial += amt ?? 0;
    if (p.origin === 'avenant' || p.origin === 'supplementaire_approuve') avenant += ramt ?? 0;
    revised += ramt ?? 0;
  }
  const pending = db.prepare(`SELECT type, count(*) n, coalesce(sum(proposed_cost_impact),0) cost, coalesce(sum(proposed_delay_days),0) delay FROM changes WHERE project_id=? AND status IN ('en_attente','brouillon') GROUP BY type`).all(pid);
  const approved = db.prepare(`SELECT type, count(*) n, coalesce(sum(approved_cost_impact),0) cost, coalesce(sum(approved_delay_days),0) delay FROM changes WHERE project_id=? AND status='approuve' GROUP BY type`).all(pid);
  return { initial_total: round2(initial), revised_total: round2(revised), avenant_prices_total: round2(avenant), unapproved_supplementary_total: round2(suppNotApproved), prices_without_amount: missing, pending_changes: pending, approved_changes: approved };
}

export function costOverview(db: DB, pid: number) {
  const cats = ['main_oeuvre', 'materiaux', 'materiel', 'sous_traitance', 'frais_chantier', 'autre'];
  const q = (sql: string) => Object.fromEntries((db.prepare(sql).all(pid) as any[]).map(r => [r.category, r.s]));
  const budget = q('SELECT category, sum(amount) s FROM cost_budget WHERE project_id=? GROUP BY category');
  const actual = q('SELECT category, sum(amount) s FROM cost_actuals WHERE project_id=? GROUP BY category');
  const forecast = q('SELECT category, sum(remaining_cost) s FROM cost_forecasts WHERE project_id=? GROUP BY category');
  const committed = (db.prepare(`SELECT coalesce(sum(pl.quantity*pl.unit_price),0) s, sum(CASE WHEN pl.unit_price IS NULL THEN 1 ELSE 0 END) nulls FROM po_lines pl JOIN purchase_orders po ON po.id=pl.po_id WHERE po.project_id=? AND po.status IN ('validee','envoyee','livree_partiellement','livree')`).get(pid) as any);
  const rows = cats.map(c => ({ category: c, budget: budget[c] ?? null, actual: actual[c] ?? null, remaining_forecast: forecast[c] ?? null,
    eac: actual[c] != null || forecast[c] != null ? (forecast[c] != null ? round2((actual[c] ?? 0) + forecast[c]) : null) : null }));
  const tot = (k: string) => rows.every(r => r[k as keyof typeof r] == null) ? null : round2(rows.reduce((s, r) => s + ((r as any)[k] ?? 0), 0));
  const eacComplete = rows.every(r => r.budget == null || r.eac != null);
  const contract = contractAmounts(db, pid);
  return {
    rows, budget_total: tot('budget'), actual_total: tot('actual'), committed_materials: round2(committed.s), committed_lines_without_price: committed.nulls ?? 0,
    eac_total: eacComplete ? tot('eac') : null, eac_complete: eacComplete,
    revenue_at_completion: contract.revised_total,
    margin_at_completion: eacComplete && tot('eac') != null && contract.prices_without_amount === 0 ? round2(contract.revised_total - tot('eac')!) : null,
    margin_note: 'Marge à terminaison = chiffre d\'affaires révisé − coût prévisionnel à terminaison (coût réel + reste à dépenser). Non calculée si une nature budgétée n\'a pas de reste à dépenser ou si des prix n\'ont pas de montant.',
  };
}
