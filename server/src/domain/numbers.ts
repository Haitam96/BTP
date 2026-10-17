// Analyse des nombres saisis à la française ou à l'anglaise, avec détection d'ambiguïtés.
export interface ParsedNumber { value: number | null; ambiguous: boolean; note?: string }

export function parseNumber(input: unknown): ParsedNumber {
  if (input == null) return { value: null, ambiguous: false };
  if (typeof input === 'number') return Number.isFinite(input) ? { value: input, ambiguous: false } : { value: null, ambiguous: false };
  let s = String(input).trim();
  if (!s || /^[-–—]+$/.test(s)) return { value: null, ambiguous: false }; // vide ≠ zéro
  s = s.replace(/[  \s]/g, '').replace(/(MAD|DH|DHS|Dhs|dh|€)$/i, '').replace(/^(MAD|DH)/i, '');
  if (!/^-?[\d.,']+$/.test(s)) return { value: null, ambiguous: false, note: `Valeur non numérique : « ${String(input).trim()} »` };
  s = s.replace(/'/g, '');
  const hasDot = s.includes('.'), hasComma = s.includes(',');
  let norm = s; let ambiguous = false; let note: string | undefined;
  if (hasDot && hasComma) {
    // le dernier séparateur est le séparateur décimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) norm = s.replace(/\./g, '').replace(',', '.');
    else norm = s.replace(/,/g, '');
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length > 2) norm = s.replace(/,/g, '');
    else norm = s.replace(',', '.');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2) norm = s.replace(/\./g, '');
    else if (parts[1].length === 3 && parts[0].length <= 3 && parts[0] !== '0') { ambiguous = true; note = `« ${s} » : point décimal ou séparateur de milliers ?`; }
  }
  const v = Number(norm);
  if (!Number.isFinite(v)) return { value: null, ambiguous: false, note: `Nombre illisible : « ${String(input).trim()} »` };
  return { value: v, ambiguous, note };
}

export const round2 = (v: number) => Math.round(v * 100) / 100;
