import { describe, it, expect } from 'vitest';
import { WorkCalendar } from '../server/src/domain/calendar';
import { computeSchedule, findCycle } from '../server/src/domain/schedule';
import { parseNumber } from '../server/src/domain/numbers';
import { normalizeUnit, unitsCompatible } from '../server/src/domain/units';
import { planPrerequisites, type Prereq } from '../server/src/domain/preparation';

const cal5 = new WorkCalendar({ workdays: '1111100' });

describe('nombres et unités', () => {
  it('distingue vide et zéro, gère les séparateurs', () => {
    expect(parseNumber('').value).toBeNull();
    expect(parseNumber('  ').value).toBeNull();
    expect(parseNumber('-').value).toBeNull();
    expect(parseNumber('0').value).toBe(0);
    expect(parseNumber('1 234,56').value).toBe(1234.56);
    expect(parseNumber('1.234,56').value).toBe(1234.56);
    expect(parseNumber('1,234.56').value).toBe(1234.56);
    expect(parseNumber('12,5 DH').value).toBe(12.5);
  });
  it('signale un nombre ambigu', () => {
    const p = parseNumber('1.250');
    expect(p.ambiguous).toBe(true);
  });
  it('normalise les unités sans conversion implicite', () => {
    expect(normalizeUnit('M2')).toBe('m²');
    expect(normalizeUnit('m³')).toBe('m³');
    expect(normalizeUnit('Ens')).toBe('forfait');
    expect(unitsCompatible('m2', 'm²')).toBe(true);
    expect(unitsCompatible('kg', 't')).toBe(false);
    expect(unitsCompatible('m', 'ml')).toBe(false);
  });
});

describe('ordonnancement CPM', () => {
  const base = { projectStart: '2026-11-02', projectCal: cal5, calendars: new Map() };
  it('calcule les 4 types de liens, décalages et marges', () => {
    const r = computeSchedule({ ...base, tasks: [
      { id: 1, name: 'A', duration_days: 5 }, { id: 2, name: 'B', duration_days: 3 }, { id: 3, name: 'C', duration_days: 2 },
      { id: 4, name: 'D', duration_days: 2 }, { id: 5, name: 'E', duration_days: 4 }], deps: [
      { pred_id: 1, succ_id: 2, type: 'FD', lag_days: 0 }, { pred_id: 1, succ_id: 3, type: 'DD', lag_days: 2 },
      { pred_id: 2, succ_id: 4, type: 'FF', lag_days: 1 }, { pred_id: 1, succ_id: 5, type: 'DF', lag_days: 6 }] });
    expect(r.tasks[1]).toMatchObject({ es: '2026-11-02', finish: '2026-11-06', total_float: 0, critical: true });
    expect(r.tasks[2].es).toBe('2026-11-09');                 // lundi après la fin de A (week-end sauté)
    expect(r.tasks[3].es).toBe('2026-11-04');                 // DD + 2 j ouvrés
    expect(r.tasks[4].finish).toBe('2026-11-12');             // FF + 1 : fin 1 j après la fin de B (11/11)
    expect(r.tasks[5].finish).toBe('2026-11-09');             // DF + 6 : fin ≥ 6 j ouvrés après début de A
    expect(r.tasks[3].total_float).toBeGreaterThan(0);
    expect(r.project_finish).toBe('2026-11-12');
  });
  it('accepte un décalage négatif (chevauchement)', () => {
    const r = computeSchedule({ ...base, tasks: [{ id: 1, name: 'A', duration_days: 5 }, { id: 2, name: 'B', duration_days: 5 }], deps: [{ pred_id: 1, succ_id: 2, type: 'FD', lag_days: -2 }] });
    expect(r.tasks[2].es).toBe('2026-11-05');
  });
  it('détecte un cycle', () => {
    expect(findCycle([[1, 2], [2, 3], [3, 1]])).toEqual([1, 2, 3, 1]);
    const r = computeSchedule({ ...base, tasks: [{ id: 1, name: 'A', duration_days: 1 }, { id: 2, name: 'B', duration_days: 1 }], deps: [{ pred_id: 1, succ_id: 2, type: 'FD', lag_days: 0 }, { pred_id: 2, succ_id: 1, type: 'FD', lag_days: 0 }] });
    expect(r.errors[0].type).toBe('cycle');
    expect(r.tasks[1].calculable).toBe(false);
  });
  it('change les dates quand le calendrier change', () => {
    const t = [{ id: 1, name: 'A', duration_days: 10 }];
    const r5 = computeSchedule({ ...base, tasks: t, deps: [] });
    const r6 = computeSchedule({ ...base, projectCal: new WorkCalendar({ workdays: '1111110' }), tasks: t, deps: [] });
    const rHol = computeSchedule({ ...base, projectCal: new WorkCalendar({ workdays: '1111100', exceptions: [{ date: '2026-11-06', is_working: 0 }] }), tasks: t, deps: [] });
    expect(r5.tasks[1].finish).toBe('2026-11-13');
    expect(r6.tasks[1].finish).toBe('2026-11-12');
    expect(rHol.tasks[1].finish).toBe('2026-11-16');
  });
  it('rend non calculable une tâche sans durée et ses successeurs', () => {
    const r = computeSchedule({ ...base, tasks: [{ id: 1, name: 'A', duration_days: null }, { id: 2, name: 'B', duration_days: 2 }], deps: [{ pred_id: 1, succ_id: 2, type: 'FD', lag_days: 0 }] });
    expect(r.tasks[1].calculable).toBe(false);
    expect(r.tasks[2].calculable).toBe(false);
  });
  it('produit des marges négatives si le délai contractuel est dépassé', () => {
    const r = computeSchedule({ ...base, deadline: '2026-11-04', tasks: [{ id: 1, name: 'A', duration_days: 5 }], deps: [] });
    expect(r.tasks[1].total_float).toBe(-2);
    expect(r.warnings.some(w => w.type === 'delai')).toBe(true);
  });
});

describe('rétroplanning de préparation', () => {
  const P = (o: Partial<Prereq>): Prereq => ({ id: 1, task_id: 10, price_id: null, type: 'fiche_technique', title: 'FT', required: 1, needs_submission: 1, status: 'brouillon', revision: 0, responsible: null,
    prep_days: 5, review_days: 10, expected_resubmissions: 0, resubmission_days: null, procurement: 0, order_requires_approval: 1, order_processing_days: null, manufacturing_days: null,
    transport_days: null, reception_control_days: null, margin_days: 0, actual_submission: null, actual_response: null, order_date: null, delivery_date: null, proof_file_id: null, proof_reference: null, blocking_reason: null, next_action: null, ...o });
  const run = (prereqs: Prereq[], links: any[] = []) => planPrerequisites({ prereqs, links, taskTargetStart: new Map([[10, '2027-03-01']]), taskLatestStart: new Map([[10, '2027-03-01']]), today: '2026-11-02', cal: cal5, basis: 'ouvres', orderBeforeApproval: false });
  it('cumule les étapes séquentielles (approbation puis commande)', () => {
    const r = run([P({ procurement: 1, order_processing_days: 5, manufacturing_days: 20, transport_days: 5, reception_control_days: 2, margin_days: 3 })]);
    const l = r.plans.get(1)!.latest;
    expect(l.available).toBe('2027-02-24');   // 3 j ouvrés de marge
    expect(l.delivery).toBe('2027-02-22');    // − 2 j contrôle
    expect(l.order).toBe('2027-01-18');       // − 5 transport − 20 fabrication
    expect(l.approval).toBe('2027-01-18');    // commande après approbation
    expect(l.submission).toBe('2027-01-04');  // − 10 j de revue
    expect(l.study_start).toBe('2026-12-28'); // − 5 j d'études
  });
  it('suit la branche contraignante si la commande peut précéder l\'approbation', () => {
    const r = run([P({ procurement: 1, order_requires_approval: 0, order_processing_days: 5, manufacturing_days: 20, transport_days: 5, reception_control_days: 2 })]);
    // la procédure du projet n'autorise pas la commande avant approbation → reste séquentiel
    expect(r.plans.get(1)!.latest.approval).toBe(r.plans.get(1)!.latest.order);
    const r2 = planPrerequisites({ prereqs: [P({ procurement: 1, order_requires_approval: 0, order_processing_days: 5, manufacturing_days: 20, transport_days: 5, reception_control_days: 2 })], links: [], taskTargetStart: new Map([[10, '2027-03-01']]), taskLatestStart: new Map([[10, '2027-03-01']]), today: '2026-11-02', cal: cal5, basis: 'ouvres', orderBeforeApproval: true });
    expect(r2.plans.get(1)!.latest.approval! > r2.plans.get(1)!.latest.order!).toBe(true);
  });
  it('enchaîne deux prérequis (échantillon après fiche technique)', () => {
    const r = run([P({ id: 1 }), P({ id: 2, title: 'Échantillon', prep_days: 3, review_days: 5 })], [{ prerequisite_id: 2, depends_on_id: 1 }]);
    expect(r.plans.get(1)!.latest.approval! <= r.plans.get(2)!.latest.study_start!).toBe(true);
  });
  it('affiche « non calculable » si un délai manque', () => {
    const r = run([P({ review_days: null })]);
    expect(r.plans.get(1)!.calculable).toBe(false);
    expect(r.plans.get(1)!.missing).toContain('délai de revue');
    expect(r.earliestStartByTask.get(10)!.date).toBeNull();
  });
});
