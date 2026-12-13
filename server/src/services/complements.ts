// Régularisation des quantités attachées, pénalités et révision des prix.
// Aucun taux, indice ou coefficient n'est prérempli : tout vient de paramètres validés avec leur source.
import type { DB } from '../lib/db.js';
import { round2 } from '../domain/numbers.js';
import { bad } from '../lib/errors.js';

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Quantité de la saisie corrigée encore « disponible » après ses régularisations non refusées. */
export function remainingAfterRegularizations(db: DB, entryId: number, excludeId?: number): number {
  const orig = db.prepare('SELECT quantity FROM quantity_entries WHERE id=?').get(entryId) as any;
  if (!orig) throw bad('Saisie corrigée introuvable');
  const regs = (db.prepare(`SELECT coalesce(sum(quantity),0) s FROM quantity_entries WHERE corrects_entry_id=? AND status<>'refusee' AND id<>?`).get(entryId, excludeId ?? -1) as any).s;
  return round2(orig.quantity + regs);
}

// ───────── Révision des prix ─────────
export interface RevisionTerm { index: string; weight: number }

/** Contrôle d'une formule K = a + Σ bi·Ii/Ii0 : termes lisibles, poids positifs, a + Σ bi = 1. */
export function checkFormula(f: { fixed_part: unknown; terms: unknown; base_month: unknown; k_decimals?: unknown }): { terms: RevisionTerm[]; errors: string[] } {
  const errors: string[] = [];
  let terms: RevisionTerm[] = [];
  try {
    const raw = typeof f.terms === 'string' ? JSON.parse(f.terms) : f.terms;
    if (!Array.isArray(raw) || !raw.length) throw 0;
    terms = raw.map((t: any) => ({ index: String(t.index ?? '').trim(), weight: Number(t.weight) }));
  } catch { errors.push('Termes : tableau JSON attendu, par exemple [{"index":"CODE","weight":0.5}]'); return { terms: [], errors }; }
  const a = Number(f.fixed_part);
  if (!Number.isFinite(a) || a < 0 || a >= 1) errors.push('Partie fixe a : nombre entre 0 et 1 attendu');
  for (const t of terms) {
    if (!t.index) errors.push('Chaque terme doit nommer son index');
    if (!Number.isFinite(t.weight) || t.weight <= 0) errors.push(`Index ${t.index || '?'} : poids positif attendu`);
  }
  if (new Set(terms.map(t => t.index)).size !== terms.length) errors.push('Un index apparaît deux fois dans la formule');
  const sum = a + terms.reduce((s, t) => s + (Number.isFinite(t.weight) ? t.weight : 0), 0);
  if (Number.isFinite(sum) && Math.abs(sum - 1) > 1e-6) errors.push(`a + Σ poids = ${Math.round(sum * 1e6) / 1e6} : la somme doit être égale à 1`);
  if (!MONTH.test(String(f.base_month ?? ''))) errors.push('Mois zéro au format AAAA-MM');
  if (f.k_decimals != null && f.k_decimals !== '' && !(Number.isInteger(Number(f.k_decimals)) && Number(f.k_decimals) >= 0 && Number(f.k_decimals) <= 8)) errors.push('Arrondi de K : nombre entier de décimales (0 à 8)');
  return { terms, errors };
}

const prevMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; };

/** Coefficient K d'une formule pour un mois ; null avec la liste des index manquants. */
export function coefficientK(db: DB, pid: number, f: any, month: string) {
  const { terms } = checkFormula(f);
  const val = (code: string, m: string) => (db.prepare('SELECT value, source FROM revision_indices WHERE project_id=? AND code=? AND month=?').get(pid, code, m) as any);
  const missing: string[] = []; const parts: string[] = [];
  let k = Number(f.fixed_part);
  for (const t of terms) {
    const i = val(t.index, month), i0 = val(t.index, f.base_month);
    if (!i) missing.push(`${t.index} (${month})`);
    if (!i0) missing.push(`${t.index} (${f.base_month}, mois zéro)`);
    if (i && i0) { k += t.weight * i.value / i0.value; parts.push(`${t.weight} × ${i.value}/${i0.value}`); }
  }
  if (missing.length) return { k: null, missing, detail: null };
  const raw = k;
  if (f.k_decimals != null) { const p = 10 ** Number(f.k_decimals); k = Math.round(k * p) / p; }
  return { k, missing, detail: `K = ${f.fixed_part} + ${parts.join(' + ')} = ${Math.round(raw * 1e6) / 1e6}${f.k_decimals != null ? ` arrondi à ${f.k_decimals} décimale(s) (au plus proche) : ${k}` : ' (non arrondi)'}` };
}

/**
 * Révision de la période : montant de période de chaque ligne × (K − 1), avec la formule validée de son lot
 * (ou la formule générale). Non calculée pour une formule dont un index manque.
 */
export function periodRevision(db: DB, pid: number, periodEnd: string, lines: { price_id: number; price_number: string; amount_period: number | null }[]) {
  const formulas = db.prepare(`SELECT * FROM revision_formulas WHERE project_id=? AND status='valide' ORDER BY id`).all(pid) as any[];
  if (!formulas.length) return null;
  const lotOf = new Map((db.prepare('SELECT id, lot_id FROM prices WHERE project_id=?').all(pid) as any[]).map(p => [p.id, p.lot_id]));
  const general = formulas.find(f => f.lot_id == null);
  const byFormula = new Map<number, { f: any; base: number; numbers: string[] }>();
  const notRevised: string[] = [];
  for (const l of lines) {
    if (l.amount_period == null || l.amount_period === 0) continue;
    const f = formulas.find(x => x.lot_id != null && x.lot_id === lotOf.get(l.price_id)) ?? general;
    if (!f) { notRevised.push(l.price_number); continue; }
    const g = byFormula.get(f.id) ?? { f, base: 0, numbers: [] };
    g.base += l.amount_period; g.numbers.push(l.price_number); byFormula.set(f.id, g);
  }
  const items: any[] = []; const missing: string[] = [];
  for (const { f, base, numbers } of byFormula.values()) {
    const month = f.month_rule === 'mois_precedent' ? prevMonth(periodEnd.slice(0, 7)) : periodEnd.slice(0, 7);
    const c = coefficientK(db, pid, f, month);
    const source = f.source_reference ?? null;
    if (c.k == null) { missing.push(...c.missing.map(m => `${f.label} : index ${m}`)); items.push({ formula_id: f.id, label: f.label, month, base: round2(base), k: null, amount: null, prices: numbers, source }); continue; }
    items.push({ formula_id: f.id, label: f.label, month, base: round2(base), k: c.k, detail: c.detail, amount: round2(base * (c.k - 1)), prices: numbers, source });
  }
  const complete = !missing.length;
  return { items, missing, not_revised: notRevised, complete, total: complete ? round2(items.reduce((s, i) => s + i.amount, 0)) : null };
}

// ───────── Pénalités ─────────
/** Proposition de montant d'une pénalité de retard à partir des paramètres financiers validés. */
export function proposePenalty(db: DB, pid: number, penaltyId: number, days: number, params: Record<string, { value: number; source: string | null }>, contractRevised: number) {
  if (!Number.isInteger(days) || days <= 0) throw bad('Nombre de jours de retard retenus : entier positif attendu');
  let amount: number; let detail: string;
  if (params.penalite_par_jour) {
    amount = days * params.penalite_par_jour.value;
    detail = `${days} j × ${params.penalite_par_jour.value} par jour (source : ${params.penalite_par_jour.source ?? '—'})`;
  } else if (params.penalite_pour_mille_par_jour) {
    if (!(contractRevised > 0)) throw bad('Montant du marché inconnu : la pénalité en ‰ ne peut pas être calculée (prix sans montant)');
    amount = days * params.penalite_pour_mille_par_jour.value / 1000 * contractRevised;
    detail = `${days} j × ${params.penalite_pour_mille_par_jour.value} ‰ × ${round2(contractRevised)} (montant du marché révisé : initial + avenants approuvés — base à confirmer selon le CPS ; source : ${params.penalite_pour_mille_par_jour.source ?? '—'})`;
  } else throw bad('Aucun taux de pénalité validé (Paramètres financiers) : saisissez le montant arrêté par la décision.');
  amount = round2(amount);
  if (params.penalite_plafond_pct && contractRevised > 0) {
    const cap = contractRevised * params.penalite_plafond_pct.value / 100;
    const already = (db.prepare(`SELECT coalesce(sum(amount),0) s FROM penalties WHERE project_id=? AND status='decidee' AND id<>?`).get(pid, penaltyId) as any).s;
    const room = round2(Math.max(0, cap - already));
    if (amount > room) { detail += ` ; plafonné à ${params.penalite_plafond_pct.value} % du marché (${round2(cap)}), déjà décidé ${round2(already)} : ${room}`; amount = room; }
  }
  return { amount, detail };
}
