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
  ['paiement', /modalit[ée]s?\s+de\s+paiement|d[ée]comptes?|r[èe]glements?/i],
  ['reception', /r[ée]ception\s+(provisoire|d[ée]finitive)/i],
  ['qualite', /essais|contr[ôo]les?\s+(de\s+)?qualit|laboratoire/i],
  ['securite', /s[ée]curit[ée]|hygi[èe]ne/i],
];
const HEADING = /^(article|art\.)\s*([0-9]+(?:[.\-][0-9]+)*\s*[a-z]?)\s*[:.\-–—]?\s*(.{0,160})$/i;

export function extractClauses(paragraphs: { text: string; loc: string }[]): ClauseCandidate[] {
  const blocks: { article: string | null; title: string | null; lines: string[]; loc: string }[] = [];
  let cur: (typeof blocks)[number] | null = null;
  for (const p of paragraphs) {
    const m = HEADING.exec(p.text.trim());
    if (m) { cur = { article: m[2].trim(), title: m[3]?.trim() || null, lines: [], loc: p.loc }; blocks.push(cur); continue; }
    if (cur) cur.lines.push(p.text);
  }
  const out: ClauseCandidate[] = [];
  for (const b of blocks) {
    const text = b.lines.join('\n').trim();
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
    if (!text && !b.title) continue;
    out.push({ article: b.article, title: b.title, text: text || (b.title ?? ''), category, param_key, param_value, source_location: b.loc, confidence: cat ? 0.6 : 0.4 });
  }
  return out;
}

/** Regroupe des lignes de PDF en paragraphes simples (avec page). */
export function linesToParagraphs(lines: { text: string; loc: string }[]) { return lines.filter(l => l.text.trim()); }
