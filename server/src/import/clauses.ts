// Repérage des clauses du CPS (texte traité comme donnée). Chaque clause et chaque valeur suggérée
// reste « à valider » : aucun paramètre financier n'est activé automatiquement.
export interface ClauseCandidate { article: string | null; title: string | null; text: string; category: string; param_key: string | null; param_value: string | null; source_location: string; confidence: number }

const CATS: [string, RegExp][] = [
  ['hierarchie_pieces', /pi[eè]ces?\s+constitutives|ordre\s+de\s+priorit|pr[ée]vau(t|dront|ent)|hi[ée]rarchie\s+des\s+pi[eè]ces/i],
  ['penalites', /p[ée]nalit[ée]s?/i],
  ['retenue_garantie', /retenue\s+de\s+garantie/i],
  ['avance', /\bavances?\b/i],
  ['revision_prix', /r[ée]vision\s+des\s+prix|prix\s+r[ée]visables|actualisation\s+des\s+prix/i],
  ['tva', /\bt\.?v\.?a\.?\b|taxe\s+sur\s+la\s+valeur/i],
  ['delai', /d[ée]lai\s+(d.ex[ée]cution|global|contractuel)/i],
  ['attachements', /attachements?|m[ée]tr[ée]s?\s+contradictoires?/i],
  ['paiement', /modalit[ée]s?\s+de\s+paiement|d[ée]comptes?|paiements?\b|r[èe]glement\s+des\s+(situations|d[ée]comptes|travaux)/i],
  ['reception', /r[ée]ception\s+(provisoire|d[ée]finitive)/i],
  ['reception', /plans?\s+conformes|recollement|dossier des ouvrages|r[ée]ception\s+(provisoire|d[ée]finitive|des travaux)/i],
  ['qualite', /essais|contr[ôo]les?\s+(de\s+)?qualit|laboratoire|[ée]chantillons?|prototypes?|assurance qualit|auto-?contr[ôo]le/i],
  ['attachements', /mode d.[ée]valuation|mode de m[ée]tr[ée]|m[ée]tr[ée]s?\b/i],
  ['securite', /s[ée]curit[ée]|hygi[èe]ne/i],
];
const HEADING = /^(article|art\.)\s*([0-9]+(?:[.\-][0-9]+)*\s*[a-z]?)\s*[:.\-–—]?\s*(.{0,160})$/i;

const NUMBERED = /^(\d{1,2}(?:\.\d{1,2}){0,2})\s*[.\-–)]?\s+([A-ZÀ-Ý][^\n]{2,110}?)\s*:?$/;
const CAPS_TITLE = (t: string) => {
  if (t.length < 6 || t.length > 90 || /[.;]$/.test(t) || /;/.test(t) || !/^[A-ZÀ-Ý]/.test(t) || t !== t.toUpperCase()) return false;
  const letters = t.replace(/[^A-Za-zÀ-ÿ]/g, '').length;
  const words = t.split(/\s+/).filter(w => w.replace(/[^A-Za-zÀ-ÿ]/g, '').length >= 3).length;
  return letters / t.replace(/\s/g, '').length >= 0.7 && (words >= 2 || (letters >= 8 && /:\s*$/.test(t)));
};

/**
 * Découpe un texte en clauses : « Article n », titres numérotés (« 4.1. Béton armé : »), titres en capitales,
 * ou titres signalés par la structure du document (kind). Les descriptifs de prix sont ignorés ici :
 * ils sont importés comme prix.
 */
export function extractClauses(paragraphs: { text: string; loc: string; kind?: string | null; label?: string | null }[]): ClauseCandidate[] {
  const blocks: { article: string | null; title: string | null; lines: string[]; loc: string }[] = [];
  let cur: (typeof blocks)[number] | null = null; let parent: string | null = null; let inPrice = false;
  const open = (article: string | null, title: string | null, loc: string) => { cur = { article, title, lines: [], loc: parent && title !== parent ? `${loc} (sous « ${parent} »)` : loc }; blocks.push(cur); };
  for (const p of paragraphs) {
    const t = p.text.trim();
    // le texte d'un descriptif de prix est importé avec le prix : il n'est pas repris en clause
    if (p.kind === 'price') { inPrice = true; cur = null; continue; }
    if (p.kind === 'chapter' || p.kind === 'article' || p.kind === 'section') { inPrice = false; parent = [p.label, t].filter(Boolean).join(' ').trim(); open(null, parent, p.loc); continue; }
    if (inPrice) continue;
    const m = HEADING.exec(t);
    if (m) { open(m[2].trim(), m[3]?.trim() || null, p.loc); continue; }
    const n = t.length < 130 ? NUMBERED.exec(t) : null;
    if (n && !/\d\s*(m|cm|mm|kg|t|%)\b/i.test(n[2].slice(0, 6))) { open(n[1], n[2].trim(), p.loc); continue; }
    if (CAPS_TITLE(t)) { parent = t.replace(/\s*:$/, ''); open(null, parent, p.loc); continue; }
    if (cur) (cur as { lines: string[] }).lines.push(t);
  }
  const out: ClauseCandidate[] = [];
  for (const b of blocks) {
    const text = b.lines.join('\n').trim();
    if (!text) continue;
    const hay = `${b.title ?? ''}\n${text}`;
    const cat = CATS.find(([, re]) => re.test(b.title ?? '')) ?? CATS.find(([, re]) => re.test(hay));
    const category = cat ? cat[0] : 'autre';
    let param_key: string | null = null; let param_value: string | null = null;
    const pct = /(\d{1,2}(?:[.,]\d+)?)\s*%/.exec(text);
    if (category === 'retenue_garantie' && pct) { param_key = 'retenue_garantie_pct'; param_value = pct[1].replace(',', '.'); }
    if (category === 'tva' && pct) { param_key = 'tva_pct'; param_value = pct[1].replace(',', '.'); }
    if (category === 'avance' && pct) { param_key = 'avance_pct'; param_value = pct[1].replace(',', '.'); }
    if (category === 'penalites') { const m = /(\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?\s*‰)[^.]{0,80}/.exec(text); if (m) param_value = m[0].trim(); }
    if (category === 'delai') { const m = /(\d+)\s*(\([^)]*\)\s*)?(jours?|mois|semaines?)(\s+calendaires|\s+ouvrables|\s+ouvr[ée]s)?/i.exec(text); if (m) param_value = m[0].trim(); }
    out.push({ article: b.article, title: b.title, text: text.slice(0, 20000), category, param_key, param_value, source_location: b.loc, confidence: cat ? 0.6 : 0.4 });
  }
  return out;
}

/** Regroupe des lignes de PDF en paragraphes simples (avec page). */
export function linesToParagraphs(lines: { text: string; loc: string }[]) { return lines.filter(l => l.text.trim()); }
