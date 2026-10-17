// Normalisation des unités. Deux unités ne sont compatibles que si leur forme normalisée est identique :
// aucune conversion implicite (kg ↔ t, m ↔ ml…) n'est faite sans validation.
const MAP: [RegExp, string][] = [
  [/^(m2|m²|m\.2|mc|m\s?carr[ée]s?)$/i, 'm²'],
  [/^(m3|m³|m\.3|m\s?cubes?)$/i, 'm³'],
  [/^(ml|m\.l\.?|mètre\s?linéaire|metre\s?lineaire|mlin)$/i, 'ml'],
  [/^(m|mètres?|metres?)$/i, 'm'],
  [/^(kg|kgs|kilogrammes?)$/i, 'kg'],
  [/^(t|tonnes?|tn)$/i, 't'],
  [/^(u|un|unité|unite|unités|pce|pièce|piece|pièces|nbre|nb|nombre|no)$/i, 'u'],
  [/^(ens|ensemble|ff|f\.f\.?|forfait|fft|ft)$/i, 'forfait'],
  [/^(l|litres?)$/i, 'l'],
  [/^(h|heures?)$/i, 'h'],
  [/^(j|jours?)$/i, 'j'],
];
export function normalizeUnit(u: string | null | undefined): string | null {
  if (u == null) return null;
  const s = String(u).trim().replace(/\s+/g, ' ');
  if (!s) return null;
  for (const [re, n] of MAP) if (re.test(s)) return n;
  return s.toLowerCase();
}
export function unitsCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeUnit(a), nb = normalizeUnit(b);
  if (na == null || nb == null) return true;
  return na === nb;
}
export const isLumpSumUnit = (u: string | null | undefined) => normalizeUnit(u) === 'forfait';
