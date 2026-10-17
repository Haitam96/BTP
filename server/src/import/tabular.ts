// Analyse d'un tableau de prix (BPU / DQE / BPDE) issu d'Excel, CSV, Word, PDF ou OCR.
// Le contenu est traité comme des données : aucune cellule n'est interprétée comme une instruction.
import { parseNumber } from '../domain/numbers.js';
import { normalizeUnit } from '../domain/units.js';

export interface Cell { text: string; numeric?: boolean; loc: string }
export interface Grid { name: string; rows: Cell[][] }
export type ColKey = 'number' | 'designation' | 'unit' | 'quantity' | 'unit_price' | 'amount';
export type ColumnMap = Partial<Record<ColKey, number>>;

export interface Issue { code: string; level: 'info' | 'warn' | 'error'; message: string }
export interface CandidateRow {
  row_index: number; source_location: string; excerpt: string; raw: string[];
  lot_code: string | null; number: string | null; designation: string | null; unit: string | null;
  quantity_text: string | null; quantity: number | null; unit_price_text: string | null; unit_price: number | null;
  amount_text: string | null; amount: number | null; price_kind: 'unitaire' | 'forfait';
  confidence: number; issues: Issue[]; decision: 'a_verifier' | 'accepter' | 'ignorer';
}

const HEADER_PATTERNS: Record<ColKey, RegExp> = {
  number: /^(n[°ºo]?\.?\s*(du\s*)?(prix|art)?\.?|num[ée]ro|n°\s*prix|prix\s*n[°º]|code|art\.?|article|r[ée]f\.?)$/i,
  designation: /(d[ée]signation|libell[ée]|description|nature\s*des\s*(travaux|ouvrages)|ouvrages?)/i,
  unit: /^(u|unit[ée]s?|u\.?\s*m\.?)$/i,
  quantity: /^(q(uanti)?t[ée]s?|qt[ée]s?|qte|quantit[ée]s?\s*(estim[ée]es?|pr[ée]vues?)?)$/i,
  unit_price: /(prix\s*unit|^p\.?\s*u\.?(\s*(ht|ttc))?$|^pu\b|prix\s*(en\s*)?(chiffres|ht)$|^prix$)/i,
  amount: /(montant|prix\s*total|^total(\s*(ht|ttc))?$|^p\.?\s*t\.?$)/i,
};

export function detectHeader(grid: Grid): { headerRow: number; map: ColumnMap; score: number } | null {
  let best: { headerRow: number; map: ColumnMap; score: number } | null = null;
  for (let r = 0; r < Math.min(grid.rows.length, 60); r++) {
    const map: ColumnMap = {};
    grid.rows[r].forEach((c, i) => {
      const t = c.text.replace(/\s+/g, ' ').trim();
      if (!t || t.length > 60) return;
      for (const k of Object.keys(HEADER_PATTERNS) as ColKey[]) if (map[k] === undefined && HEADER_PATTERNS[k].test(t)) { map[k] = i; break; }
    });
    const score = Object.keys(map).length + (map.designation !== undefined ? 1 : 0);
    if (score >= 3 && (!best || score > best.score)) best = { headerRow: r, map, score };
  }
  return best;
}

const TOTAL_RE = /^(sous[\s-]?total|total|montant\s+total|total\s+g[ée]n[ée]ral|report|[àa]\s+reporter|montant\s+(ht|ttc|tva)|t\.?v\.?a\.?|total\s+ttc|arr[êe]t[ée])/i;
const LOT_RE = /^(lot|chapitre|titre|partie|sous[\s-]?chapitre|corps\s+d.[ée]tat)\b\s*([\w.\-/]*)/i;

export function parseGrid(grid: Grid, opts: { map?: ColumnMap; headerRow?: number; baseConfidence: number; startIndex?: number }): { rows: CandidateRow[]; messages: string[]; map: ColumnMap | null; headerRow: number | null } {
  const messages: string[] = [];
  let map = opts.map ?? null; let headerRow = opts.headerRow ?? null;
  if (!map) {
    const h = detectHeader(grid);
    if (!h) { messages.push(`Feuille/page « ${grid.name} » : en-tête de tableau non reconnu (colonnes à associer manuellement).`); return { rows: [], messages, map: null, headerRow: null }; }
    map = h.map; headerRow = h.headerRow;
    messages.push(`« ${grid.name} » : en-tête ligne ${h.headerRow + 1}, colonnes reconnues : ${Object.keys(map).join(', ')}`);
  }
  if (map.designation === undefined) { messages.push(`« ${grid.name} » : colonne désignation introuvable.`); return { rows: [], messages, map, headerRow }; }
  const headerTexts = headerRow != null ? grid.rows[headerRow].map(c => c.text.trim().toLowerCase()) : [];
  const out: CandidateRow[] = [];
  let lot: string | null = null; let idx = opts.startIndex ?? 0;
  const cell = (row: Cell[], k: ColKey) => (map![k] !== undefined ? row[map![k]!] : undefined);
  for (let r = (headerRow ?? -1) + 1; r < grid.rows.length; r++) {
    const row = grid.rows[r];
    const texts = row.map(c => c.text.trim());
    if (!texts.some(Boolean)) continue;
    // en-tête répété (tableau multipage)
    if (headerTexts.length && texts.filter((t, i) => t && t.toLowerCase() === headerTexts[i]).length >= 2) { messages.push(`${row[0]?.loc ?? ''} : en-tête répété ignoré (tableau multipage)`); continue; }
    const num = cell(row, 'number'); const des = cell(row, 'designation'); const un = cell(row, 'unit');
    const qt = cell(row, 'quantity'); const pu = cell(row, 'unit_price'); const am = cell(row, 'amount');
    const numText = num?.text.trim() || null; const desText = des?.text.replace(/\s+/g, ' ').trim() || null;
    const unitText = un?.text.trim() || null;
    const loc = `${row.find(c => c.loc)?.loc ?? grid.name}`;
    const excerpt = texts.filter(Boolean).join(' | ').slice(0, 400);
    const issues: Issue[] = [];
    const base: CandidateRow = { row_index: idx++, source_location: loc, excerpt, raw: texts, lot_code: lot, number: numText, designation: desText, unit: unitText,
      quantity_text: qt?.text.trim() || null, quantity: null, unit_price_text: pu?.text.trim() || null, unit_price: null, amount_text: am?.text.trim() || null, amount: null,
      price_kind: 'unitaire', confidence: opts.baseConfidence, issues, decision: 'a_verifier' };

    const label = (desText ?? numText ?? '');
    if (TOTAL_RE.test(label) || (numText && TOTAL_RE.test(numText))) { issues.push({ code: 'total', level: 'info', message: 'Ligne de total / report : non importée' }); base.decision = 'ignorer'; out.push(base); continue; }
    const lotMatch = (numText && LOT_RE.exec(numText)) || (desText && !numText && LOT_RE.exec(desText));
    if (lotMatch && !base.unit_price_text && !unitText) {
      lot = (lotMatch[2] || desText || numText || '').replace(/[:.\-–]+$/, '') || null;
      base.lot_code = lot; issues.push({ code: 'titre', level: 'info', message: `Titre de lot / chapitre « ${label.slice(0, 60)} »` }); base.decision = 'ignorer'; out.push(base); continue;
    }
    // désignation sur plusieurs lignes : rattachée à la ligne précédente
    if (!numText && desText && !unitText && !base.unit_price_text && !base.quantity_text) {
      const prev = [...out].reverse().find(x => x.decision !== 'ignorer');
      if (prev) {
        prev.designation = `${prev.designation ?? ''} ${desText}`.trim();
        prev.excerpt = `${prev.excerpt} / ${excerpt}`.slice(0, 600);
        if (!prev.issues.some(i => i.code === 'multiligne')) { prev.issues.push({ code: 'multiligne', level: 'warn', message: 'Désignation reconstituée sur plusieurs lignes : vérifier le texte exact' }); prev.confidence = Math.round((prev.confidence - 0.1) * 100) / 100; prev.decision = 'a_verifier'; }
        idx--; continue;
      }
      issues.push({ code: 'texte_isole', level: 'info', message: 'Texte sans numéro ni prix' }); base.decision = 'ignorer'; out.push(base); continue;
    }
    if (!numText) { issues.push({ code: 'numero_absent', level: 'error', message: 'Numéro de prix absent' }); base.confidence -= 0.4; }
    else if (num?.numeric) { issues.push({ code: 'numero_numerique', level: 'warn', message: `Numéro stocké comme nombre dans la source (« ${numText} ») : vérifier zéros initiaux et sous-numéros` }); base.confidence -= 0.25; }
    if (!desText) { issues.push({ code: 'designation_absente', level: 'error', message: 'Désignation absente' }); base.confidence -= 0.4; }
    const unitNorm = normalizeUnit(unitText);
    if (!unitText) { issues.push({ code: 'unite_absente', level: 'warn', message: 'Unité absente' }); base.confidence -= 0.15; }
    if (unitNorm === 'forfait') base.price_kind = 'forfait';
    for (const [k, target, labelK] of [['quantity_text', 'quantity', 'Quantité'], ['unit_price_text', 'unit_price', 'Prix unitaire'], ['amount_text', 'amount', 'Montant']] as const) {
      const src = (base as any)[k] as string | null;
      const p = parseNumber(src);
      (base as any)[target] = p.value;
      if (p.note && p.value == null) { issues.push({ code: `${target}_illisible`, level: 'warn', message: `${labelK} : ${p.note}` }); base.confidence -= 0.2; }
      if (p.ambiguous) { issues.push({ code: `${target}_ambigu`, level: 'warn', message: `${labelK} : ${p.note}` }); base.confidence -= 0.2; }
      if (p.value != null && p.value < 0) { issues.push({ code: `${target}_negatif`, level: 'error', message: `${labelK} négatif` }); base.confidence -= 0.3; }
    }
    if (map.quantity !== undefined && base.quantity == null && !base.quantity_text) issues.push({ code: 'quantite_absente', level: 'info', message: 'Quantité absente (non assimilée à zéro)' });
    if (base.unit_price == null) { issues.push({ code: 'prix_absent', level: 'warn', message: 'Prix unitaire absent (un prix absent n\'est pas gratuit)' }); base.confidence -= 0.15; }
    if (base.quantity != null && base.unit_price != null && base.amount != null) {
      const calc = base.quantity * base.unit_price;
      if (Math.abs(calc - base.amount) > Math.max(0.02, Math.abs(base.amount) * 0.005)) { issues.push({ code: 'ecart_calcul', level: 'warn', message: `Écart de calcul : ${base.quantity} × ${base.unit_price} = ${Math.round(calc * 100) / 100} ≠ montant ${base.amount}` }); base.confidence -= 0.2; }
    }
    base.confidence = Math.max(0, Math.min(1, Math.round(base.confidence * 100) / 100));
    base.decision = issues.some(i => i.level !== 'info') || base.confidence < 0.85 ? 'a_verifier' : 'accepter';
    out.push(base);
  }
  // doublons dans le fichier
  const seen = new Map<string, CandidateRow>();
  for (const r of out) {
    if (r.decision === 'ignorer' || !r.number) continue;
    const k = r.number.trim();
    if (seen.has(k)) {
      for (const x of [seen.get(k)!, r]) if (!x.issues.some(i => i.code === 'doublon')) { x.issues.push({ code: 'doublon', level: 'error', message: `Numéro ${k} présent plusieurs fois dans la pièce : ne pas fusionner sans confirmation` }); x.decision = 'a_verifier'; x.confidence = Math.max(0, x.confidence - 0.3); }
    } else seen.set(k, r);
  }
  return { rows: out, messages, map, headerRow };
}

/** Découpe une ligne de texte (PDF/OCR) en cellules selon les grands espacements. */
export function splitTextLine(line: string): string[] {
  return line.split(/\s{2,}|\t+/).map(s => s.trim()).filter(Boolean);
}

/** Heuristique de dernier recours pour une ligne de texte de bordereau : « N° désignation … unité PU ». */
export function heuristicPriceLine(cells: string[]): string[] | null {
  if (cells.length < 3) return null;
  const numRe = /^[A-Z]{0,3}[\d]+([.\-/][\dA-Za-z]+)*[a-z]?$/;
  if (!numRe.test(cells[0])) return null;
  const tailNums: string[] = [];
  let i = cells.length - 1;
  while (i > 1 && parseNumber(cells[i]).value != null && tailNums.length < 3) { tailNums.unshift(cells[i]); i--; }
  const unit = cells[i]; const des = cells.slice(1, i).join(' ');
  if (!des || !normalizeUnit(unit) || unit.length > 12) return null;
  const [q, pu, mt] = tailNums.length === 3 ? tailNums : tailNums.length === 2 ? [null, tailNums[0], tailNums[1]] : [null, tailNums[0], null];
  return [cells[0], des, unit, q ?? '', pu ?? '', mt ?? ''];
}
