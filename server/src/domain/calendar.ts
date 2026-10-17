// Calendriers de travail. Les dates sont manipulées en numéros de jour (jours depuis 1970-01-01, UTC).
// Convention « bornes » : une tâche de durée d commence au début du jour S et finit à la borne F
// (début du jour suivant son dernier jour travaillé). Durée 0 (jalon) : F = S.
export const toDay = (iso: string): number => Math.floor(Date.parse(iso + 'T00:00:00Z') / 86400000);
export const toIso = (d: number): string => new Date(d * 86400000).toISOString().slice(0, 10);
export const weekdayIndex = (d: number) => (d + 3) % 7; // 0 = lundi … 6 = dimanche

export interface CalendarDef { id?: number; workdays: string; exceptions?: { date: string; is_working: number }[] }

export class WorkCalendar {
  private mask: boolean[];
  private exc = new Map<number, boolean>();
  constructor(def: CalendarDef) {
    if (!/^[01]{7}$/.test(def.workdays)) throw new Error('Calendrier invalide');
    this.mask = def.workdays.split('').map(c => c === '1');
    for (const e of def.exceptions ?? []) this.exc.set(toDay(e.date), !!e.is_working);
    if (!this.mask.some(Boolean) && ![...this.exc.values()].some(Boolean)) throw new Error('Calendrier sans aucun jour travaillé');
  }
  isWork(d: number): boolean { const e = this.exc.get(d); return e !== undefined ? e : this.mask[weekdayIndex(d)]; }
  private guard(n: number) { if (n > 20000) throw new Error('Calendrier : aucun jour travaillé trouvé dans l\'intervalle'); }
  snapFwd(d: number): number { let i = 0; while (!this.isWork(d)) { d++; this.guard(++i); } return d; }
  snapBack(d: number): number { let i = 0; while (!this.isWork(d)) { d--; this.guard(++i); } return d; }
  /** Borne de fin après n jours travaillés à partir de start (start supposé travaillé). */
  addWork(start: number, n: number): number {
    let cur = start, c = 0, i = 0;
    while (c < n) { if (this.isWork(cur)) c++; cur++; this.guard(++i); }
    return cur;
  }
  /** Début tel que addWork(début, n) = end (end est une borne). */
  subWork(end: number, n: number): number {
    let cur = end, c = 0, i = 0;
    while (c < n) { cur--; if (this.isWork(cur)) c++; this.guard(++i); }
    return n === 0 ? end : cur;
  }
  /** Décale une borne de L jours travaillés (L positif ou négatif). */
  shift(d: number, L: number): number {
    if (L === 0) return d;
    if (L > 0) return this.addWork(d, L);
    let cur = d, c = 0, i = 0;
    while (c < -L) { cur--; if (this.isWork(cur)) c++; this.guard(++i); }
    return cur;
  }
  /** Nombre signé de jours travaillés dans [a, b). */
  countWork(a: number, b: number): number {
    if (a === b) return 0;
    const sign = a < b ? 1 : -1; const [lo, hi] = a < b ? [a, b] : [b, a];
    let c = 0; for (let d = lo; d < hi; d++) if (this.isWork(d)) c++;
    return sign * c;
  }
  /** Dernier jour travaillé d'une tâche (affichage) à partir de sa borne de fin. */
  lastWorkDay(start: number, end: number): number { return end > start ? this.snapBack(end - 1) : start; }
}

/** Délai à rebours ou en avant selon la base du projet (jours ouvrés ou calendaires). */
export function shiftBy(cal: WorkCalendar, basis: 'ouvres' | 'calendaires', d: number, n: number): number {
  return basis === 'calendaires' ? d + n : cal.shift(d, n);
}
