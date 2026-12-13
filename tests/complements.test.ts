import { describe, it, expect } from 'vitest';
import { makeApp, setupProject, csv, importPrices, Client } from './helpers';

// Données FICTIVES (« FICTIF-CPL-… ») : aucun taux, index ou prix ne provient d'un marché réel.
async function projectWithAttachedQuantity() {
  const { app, db } = await makeApp();
  const { c, pid } = await setupProject(app, db);
  const P = (s: string) => `/api/p/${pid}${s}`;
  const { batch } = await importPrices(c, pid, csv([['N° prix', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'], ['FICTIF-CPL-01', 'Béton fictif', 'm3', '100', '100,00']]));
  await c.post(P(`/imports/${batch.id}/validate`));
  const price = (await c.get(P('/r/prices')))[0];
  const q = await c.post(P('/r/quantity_entries'), { date: '2026-11-10', price_id: price.id, quantity: 50 });
  await c.post(P('/quantities/transition'), { ids: [q.id], action: 'accepter', reference: 'PV fictif 1' });
  const att = await c.post(P('/r/attachments'), { number: 'ATT-1', period_end: '2026-11-30' });
  await c.post(P(`/attachments/${att.id}/collect`));
  await c.post(P(`/attachments/${att.id}/status`), { status: 'presente' });
  await c.post(P(`/attachments/${att.id}/status`), { status: 'contradictoire_valide', signatory: 'MOE fictif' });
  return { app, db, c, pid, P, price, q };
}
async function approveSituation(c: Client, P: (s: string) => string, end: string) {
  const s = await c.post(P('/situations/generate'), { period_end: end });
  await c.post(P(`/situations/${s.id}/submit`)); await c.post(P(`/situations/${s.id}/approve`));
  return s;
}
async function validParam(c: Client, P: (s: string) => string, key: string, value: number) {
  const fp = await c.post(P('/r/finance_params'), { key, value, source_reference: 'CPS fictif, article de test' });
  await c.post(P(`/finance_params/${fp.id}/validate`));
}

describe('compléments : régularisation, pénalités, révision, filtres, comptes', () => {
  it('régularise une quantité attachée dans l\'attachement suivant, sans dépasser la saisie', async () => {
    const { c, P, price, q } = await projectWithAttachedQuantity();
    await approveSituation(c, P, '2026-11-30');
    await c.patch(P(`/r/quantity_entries/${q.id}`), { quantity: 40 }, 409);                     // attachée : verrouillée
    await c.post(P(`/quantities/${q.id}/regularize`), { delta: -60, reason: 'Métré contradictoire revu' }, 400); // > saisie
    await c.post(P(`/quantities/${q.id}/regularize`), { delta: -10, reason: 'abc' }, 400);     // motif trop court
    await c.post(P(`/quantities/${q.id}/regularize`), { delta: -10, reason: 'Métré contradictoire revu', date: '2026-11-15' }, 400); // avant l'arrêté
    const r = await c.post(P(`/quantities/${q.id}/regularize`), { delta: -10, reason: 'Métré contradictoire revu', date: '2026-12-05' });
    expect(r.remaining_after).toBe(40);
    const reg = (await c.get(P(`/r/quantity_entries?id=${r.new_id}`)))[0];
    expect(reg).toMatchObject({ quantity: -10, status: 'declaree', corrects_entry_id: q.id, attachment_id: null });
    await c.patch(P(`/r/quantity_entries/${r.new_id}`), { quantity: -55 }, 400);                // dépasserait la saisie
    await c.patch(P(`/r/quantity_entries/${r.new_id}`), { quantity: -12 });
    // une saisie ordinaire négative reste interdite ; corrects_entry_id n'est pas modifiable à la main
    await c.post(P('/r/quantity_entries'), { date: '2026-12-05', price_id: price.id, quantity: -5, corrects_entry_id: q.id }, 400);
    await c.post(P('/quantities/transition'), { ids: [r.new_id], action: 'accepter', reference: 'Attachement fictif 2' });
    const att2 = await c.post(P('/r/attachments'), { number: 'ATT-2', period_end: '2026-12-31' });
    expect((await c.post(P(`/attachments/${att2.id}/collect`))).added).toBe(1);
    await c.post(P(`/attachments/${att2.id}/status`), { status: 'presente' });
    await c.post(P(`/attachments/${att2.id}/status`), { status: 'contradictoire_valide', signatory: 'MOE fictif' });
    const s2 = await c.get(P('/situations/preview?period_end=2026-12-31'));
    expect(s2.lines[0]).toMatchObject({ cumulative_qty: 38, previous_qty: 50, period_qty: -12, amount_period: -1200 });
    expect(s2.gross_cumulative).toBe(3800);
    expect(s2.alerts.join()).toMatch(/négatif/);
    const prod = await c.get(P('/production?date=2026-12-31&basis=acceptee'));
    expect(prod.rows[0].accepted_qty).toBe(38);
    // une saisie non attachée ne se régularise pas : elle se corrige
    const q2 = await c.post(P('/r/quantity_entries'), { date: '2027-01-04', price_id: price.id, quantity: 5 });
    await c.post(P(`/quantities/${q2.id}/regularize`), { delta: -1, reason: 'Métré contradictoire revu' }, 409);
  });

  it('pénalités : proposition calculée, seule une décision référencée est déduite, une seule fois', async () => {
    const { c, P } = await projectWithAttachedQuantity();
    const pen = await c.post(P('/r/penalties'), { reference: 'Constat fictif n°1', days_late: 5, late_from: '2026-11-01', late_to: '2026-11-05' });
    expect(pen.status).toBe('constatee');
    await c.post(P(`/penalties/${pen.id}/compute`), {}, 400);                                // aucun taux validé
    const constat = await c.get(P('/situations/preview?period_end=2026-11-30'));
    expect(constat.deductions).toEqual([]);                                                   // un constat seul n'est jamais déduit
    expect(constat.not_calculated.join()).toMatch(/aucune décision de pénalité/);
    await validParam(c, P, 'penalite_pour_mille_par_jour', 1);
    await validParam(c, P, 'penalite_plafond_pct', 0.3);
    const computed = await c.post(P(`/penalties/${pen.id}/compute`));
    // 5 j × 1 ‰ × 10 000 = 50, plafonné à 0,3 % × 10 000 = 30
    expect(computed.computed_amount).toBe(30);
    expect(computed.calc_detail).toMatch(/plafonné/);
    await c.post(P(`/penalties/${pen.id}/decide`), { amount: 30, decision_date: '2026-11-20' }, 400); // référence obligatoire
    const d = await c.post(P(`/penalties/${pen.id}/decide`), { amount: 25, decision_reference: 'Décision MOA fictive n°3', decision_date: '2026-11-20' });
    expect(d.status).toBe('decidee'); expect(d._warnings.join()).toMatch(/différent du calcul/);
    await c.patch(P(`/r/penalties/${pen.id}`), { days_late: 9 }, 409);
    const s = await c.get(P('/situations/preview?period_end=2026-11-30'));
    const ded = s.deductions.find((x: any) => x.key === 'penalites');
    expect(ded).toMatchObject({ amount: 25, source: 'Décision MOA fictive n°3' });
    expect(s.net_period).toBe(4975);
    expect((await c.get(P('/situations/preview?period_end=2026-11-15'))).deductions).toEqual([]); // décision postérieure à l'arrêté
    const sit = await approveSituation(c, P, '2026-11-30');
    expect((await c.get(P(`/r/penalties?id=${pen.id}`)))[0].situation_id).toBe(sit.id);
    expect((await c.get(P('/situations/preview?period_end=2026-12-31'))).deductions).toEqual([]); // pas de double déduction
    await c.post(P(`/penalties/${pen.id}/cancel`), { reason: 'Remise gracieuse fictive' }, 409);
  });

  it('révision des prix : formule validée et sourcée, index saisis, non calculée si un index manque', async () => {
    const { c, P } = await projectWithAttachedQuantity();
    await c.post(P('/r/revision_formulas'), { label: 'Formule fictive', fixed_part: 0.15, terms: '[{"index":"IDX-FICTIF","weight":0.8}]', base_month: '2026-10' }, 400); // somme ≠ 1
    const f = await c.post(P('/r/revision_formulas'), { label: 'Formule fictive', fixed_part: 0.15, terms: '[{"index":"IDX-FICTIF","weight":0.85}]', base_month: '2026-10' });
    await c.post(P(`/revision_formulas/${f.id}/validate`), {}, 400);                          // sans source
    await c.patch(P(`/r/revision_formulas/${f.id}`), { source_reference: 'CPS fictif, article de test' });
    await c.post(P(`/revision_formulas/${f.id}/validate`));
    await validParam(c, P, 'tva_pct', 20);
    await c.post(P('/r/revision_indices'), { code: 'IDX-FICTIF', month: '2026-10', value: 100 }, 400); // source obligatoire
    await c.post(P('/r/revision_indices'), { code: 'IDX-FICTIF', month: '2026-10', value: 100, source: 'Bulletin fictif' });
    const missing = await c.get(P('/situations/preview?period_end=2026-11-30'));
    expect(missing.revision.total).toBeNull();
    expect(missing.not_calculated.join()).toMatch(/IDX-FICTIF \(2026-11\)/);
    expect(missing.net_period).toBe(6000);                                                    // 5 000 + TVA 20 %, sans révision supposée
    const draft = await c.post(P('/situations/generate'), { period_end: '2026-11-30' });
    await c.post(P(`/situations/${draft.id}/submit`));
    await c.post(P('/r/revision_indices'), { code: 'IDX-FICTIF', month: '2026-11', value: 110, source: 'Bulletin fictif' });
    await c.post(P(`/situations/${draft.id}/approve`), {}, 409);                              // données changées : régénérer
    const s = await c.get(P('/situations/preview?period_end=2026-11-30'));
    expect(s.revision.items[0].k).toBeCloseTo(1.085, 10);                                     // 0,15 + 0,85 × 110/100
    expect(s.revision.total).toBe(425);
    expect(s.base_period).toBe(5425);
    expect(s.tva.amount).toBe(1085);
    expect(s.net_period).toBe(6510);
    const k = await c.get(P(`/revision_formulas/${f.id}/k?month=2026-11`));
    expect(k.detail).toMatch(/non arrondi/);
    await c.patch(P(`/r/revision_formulas/${f.id}`), { k_decimals: 2 });
    expect((await c.get(P(`/r/revision_formulas?id=${f.id}`)))[0].status).toBe('a_valider');   // modifiée → à revalider
    expect((await c.get(P('/situations/preview?period_end=2026-11-30'))).revision).toBeNull();
  });

  it('liens créés depuis le Gantt : type contrôlé, pas de doublon, aperçu avant enregistrement', async () => {
    const { app, db } = await makeApp();
    const { c, pid } = await setupProject(app, db);
    const P = (s: string) => `/api/p/${pid}${s}`;
    const a = await c.post(P('/r/tasks'), { name: 'Tâche A fictive', duration_days: 3 });
    const b = await c.post(P('/r/tasks'), { name: 'Tâche B fictive', duration_days: 2 });
    const mods = [{ add_dependency: { pred_id: a.id, succ_id: b.id, type: 'FD', lag_days: 1 } }];
    const prev = await c.post(P('/schedule/preview'), { modifications: mods });
    expect(prev.moved.find((m: any) => m.id === b.id)).toBeTruthy();
    expect((await c.get(P('/r/dependencies'))).length).toBe(0);                               // l'aperçu n'enregistre rien
    await c.post(P('/schedule/apply'), { modifications: [{ add_dependency: { pred_id: a.id, succ_id: b.id, type: 'XX', lag_days: 0 } }], reason: 'Lien posé sur le Gantt' }, 400);
    await c.post(P('/schedule/apply'), { modifications: mods, reason: 'Lien posé sur le Gantt' });
    expect((await c.get(P('/r/dependencies')))[0]).toMatchObject({ pred_id: a.id, succ_id: b.id, type: 'FD', lag_days: 1 });
    await c.post(P('/schedule/apply'), { modifications: mods, reason: 'Lien posé sur le Gantt' }, 409);
    await c.post(P('/schedule/apply'), { modifications: [{ add_dependency: { pred_id: b.id, succ_id: a.id, type: 'FD', lag_days: 0 } }], reason: 'Lien posé sur le Gantt' }, 409); // cycle
  });

  it('filtres enregistrés personnels et partagés ; administration des comptes', async () => {
    const { app, db } = await makeApp();
    const { c, pid } = await setupProject(app, db);
    const P = (s: string) => `/api/p/${pid}${s}`;
    await c.post(P('/members'), { email: 'chef@test.invalid', name: 'Chef fictif', role: 'chef_chantier', password: 'motdepasse-test' });
    await c.post(P('/members'), { email: 'lecteur@test.invalid', name: 'Lecteur fictif', role: 'lecteur', password: 'motdepasse-test' });
    const chef = await new Client(app).login('chef@test.invalid');
    const lect = await new Client(app).login('lecteur@test.invalid');
    await c.post(P('/saved_filters'), { view: 'production', name: 'Mes prix', config: { lot: 1 } });
    await c.post(P('/saved_filters'), { view: 'production', name: 'Gros œuvre', config: { lot: 2 }, shared: true });
    await lect.post(P('/saved_filters'), { view: 'production', name: 'Partage', config: {}, shared: true }, 403);
    const seen = await chef.get(P('/saved_filters?view=production'));
    expect(seen.map((f: any) => f.name)).toEqual(['Gros œuvre']);
    await chef.call('DELETE', P(`/saved_filters/${seen[0].id}`), undefined, 403);
    expect((await c.get(P('/saved_filters?view=production'))).length).toBe(2);

    await chef.get('/api/admin/users', 403);
    const users = await c.get('/api/admin/users');
    const u = users.find((x: any) => x.email === 'chef@test.invalid');
    expect(u.projects).toMatch(/TEST-01 : chef_chantier/);
    const r = await c.post(`/api/admin/users/${u.id}`, { reset_password: true });
    expect(r.temporary_password.length).toBeGreaterThanOrEqual(12);
    await chef.get('/api/auth/me', 401);                                                      // sessions fermées
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'chef@test.invalid', password: r.temporary_password } });
    expect(login.statusCode).toBe(200);
    await c.post(`/api/admin/users/${u.id}`, { active: false });
    const refused = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'chef@test.invalid', password: r.temporary_password } });
    expect(refused.statusCode).toBe(401);
    const me = users.find((x: any) => x.email === 'admin@test.invalid');
    await c.post(`/api/admin/users/${me.id}`, { active: false }, 409);
  });
});
