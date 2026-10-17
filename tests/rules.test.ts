import { describe, it, expect, beforeAll } from 'vitest';
import { makeApp, setupProject, addUser, Client } from './helpers';

// Données fictives créées directement par l'API (préfixe FICTIF).
describe('règles métier et droits', () => {
  let app: any, db: any, c: Client, pid: number;
  const P = (s: string) => `/api/p/${pid}${s}`;
  let price: any, priceKg: any, forfait: any, t1: any, t2: any, report: any, worker: any;
  beforeAll(async () => {
    ({ app, db } = await makeApp());
    ({ c, pid } = await setupProject(app, db));
    const lot = await c.post(P('/r/lots'), { code: 'GO', name: 'Gros œuvre fictif' });
    const mk = async (o: any) => { const r = await c.post(P('/r/prices'), { lot_id: lot.id, ...o }); await c.post(P(`/prices/${r.id}/validate`)); return r; };
    price = await mk({ number: 'FICTIF-001', designation: 'Béton fictif', unit: 'm3', contract_qty: 100, unit_price: 1000 });
    priceKg = await mk({ number: 'FICTIF-002', designation: 'Acier fictif', unit: 'kg', contract_qty: 5000, unit_price: 15 });
    forfait = await mk({ number: 'FICTIF-003', designation: 'Installation fictive', unit: 'Ens', price_kind: 'forfait', contract_qty: 1, unit_price: 50000 });
    const z1 = await c.post(P('/r/locations'), { type: 'zone', code: 'Z1', name: 'Zone 1' });
    const z2 = await c.post(P('/r/locations'), { type: 'zone', code: 'Z2', name: 'Zone 2' });
    t1 = await c.post(P('/r/tasks'), { name: 'Voiles Z1', duration_days: 5, location_id: z1.id });
    t2 = await c.post(P('/r/tasks'), { name: 'Voiles Z2', duration_days: 5, location_id: z2.id });
    for (const t of [t1, t2]) { await c.post(P('/r/task_prices'), { task_id: t.id, price_id: price.id, allocated_qty: 50 }); await c.post(P('/r/task_prices'), { task_id: t.id, price_id: priceKg.id, allocated_qty: 2500 }); }
    report = await c.post(P('/r/daily_reports'), { date: '2026-11-03' });
    const co = await c.post(P('/r/companies'), { name: 'Entreprise fictive' });
    worker = await c.post(P('/r/workers'), { name: 'Ouvrier fictif', company_id: co.id, trade: 'Coffreur' });
  });

  it('relie un prix à plusieurs tâches et une tâche à plusieurs prix, sans double comptage', async () => {
    await c.post(P('/r/quantity_entries'), { report_id: report.id, date: '2026-11-03', price_id: price.id, task_id: t1.id, quantity: 10 });
    await c.post(P('/r/quantity_entries'), { report_id: report.id, date: '2026-11-03', price_id: price.id, task_id: t2.id, quantity: 5 });
    const prod = await c.get(P('/production?date=2026-11-03&basis=declaree'));
    const row = prod.rows.find((r: any) => r.price_id === price.id);
    expect(row.declared_qty).toBe(15);            // chaque saisie comptée une fois, quel que soit le nombre de tâches liées
    expect(row.task_ids.sort()).toEqual([t1.id, t2.id].sort());
    await c.post(P('/r/task_prices'), { task_id: t1.id, price_id: price.id, allocated_qty: 80 }, 409); // lien en double refusé
  });
  it('avertit si les allocations dépassent la quantité révisée', async () => {
    const t3 = await c.post(P('/r/tasks'), { name: 'Reprise fictive', duration_days: 1 });
    const r = await c.post(P('/r/task_prices'), { task_id: t3.id, price_id: price.id, allocated_qty: 10 });
    expect(r._warnings.join()).toMatch(/double comptage/);
  });
  it('n\'additionne pas des unités incompatibles', async () => {
    await c.post(P('/r/quantity_entries'), { report_id: report.id, date: '2026-11-03', price_id: priceKg.id, quantity: 10, unit: 'm3' }, 400);
    const prod = await c.get(P('/production?date=2026-11-03'));
    expect(prod.rows.find((r: any) => r.price_id === priceKg.id).declared_qty).toBe(0);
  });
  it('refuse le pointage double d\'un ouvrier et la sur-allocation de ses heures', async () => {
    const a = await c.post(P('/r/attendance'), { report_id: report.id, worker_id: worker.id, hours_normal: 8 });
    await c.post(P('/r/attendance'), { report_id: report.id, worker_id: worker.id, hours_normal: 8 }, 409);
    await c.post(P('/r/hour_allocations'), { attendance_id: a.id, task_id: t1.id, price_id: price.id, hours: 5 });
    await c.post(P('/r/hour_allocations'), { attendance_id: a.id, task_id: t2.id, price_id: price.id, hours: 3 });
    await c.post(P('/r/hour_allocations'), { attendance_id: a.id, task_id: t2.id, hours: 1 }, 400);
    const prod = await c.get(P('/production?date=2026-11-03'));
    expect(prod.rows.find((r: any) => r.price_id === price.id).hours).toBe(8);
  });
  it('une reprise ne crée pas de quantité rémunérable', async () => {
    await c.post(P('/r/quantity_entries'), { report_id: report.id, date: '2026-11-03', price_id: price.id, quantity: 2, is_rework: true });
    const row = (await c.get(P('/production?date=2026-11-03'))).rows.find((r: any) => r.price_id === price.id);
    expect(row.declared_qty).toBe(15); expect(row.rework_qty).toBe(2);
  });
  it('forfait : pas de métré, avancement par jalons validés', async () => {
    await c.post(P('/r/quantity_entries'), { date: '2026-11-03', price_id: forfait.id, quantity: 1 }, 400);
    let row = (await c.get(P('/production?date=2026-11-03'))).rows.find((r: any) => r.price_id === forfait.id);
    expect(row.progress).toBeNull(); expect(row.progress_note).toMatch(/jalons/);
    const m = await c.post(P('/r/price_milestones'), { price_id: forfait.id, label: 'Installation', pct: 60, rule_source: 'règle fictive' });
    await c.post(P('/r/price_milestones'), { price_id: forfait.id, label: 'Repli', pct: 40, rule_source: 'règle fictive' });
    await c.post(P(`/milestones/${m.id}/declare`), { date: '2026-11-03' });
    await c.post(P(`/milestones/${m.id}/accept`), { reference: 'PV fictif' });
    row = (await c.get(P('/production?date=2026-11-03&basis=acceptee'))).rows.find((r: any) => r.price_id === forfait.id);
    expect(row.progress).toBe(0.6); expect(row.value_realized).toBe(30000);
  });
  it('avenant : la variation ne compte qu\'après approbation, dépassement signalé', async () => {
    await c.post(P('/r/quantity_entries'), { date: '2026-11-04', price_id: price.id, quantity: 90 });
    let row = (await c.get(P('/production?date=2026-11-04'))).rows.find((r: any) => r.price_id === price.id);
    expect(row.remaining_qty).toBe(-5);
    expect(row.alerts.join()).toMatch(/Dépassement/);
    const ch = await c.post(P('/r/changes'), { type: 'avenant', reference: 'AV-FICTIF-1', title: 'Avenant fictif' });
    await c.post(P('/r/change_lines'), { change_id: ch.id, price_id: price.id, qty_variation: 20 });
    row = (await c.get(P('/production?date=2026-11-04'))).rows.find((r: any) => r.price_id === price.id);
    expect(row.revised_qty).toBe(100);
    await c.post(P(`/changes/${ch.id}/approve`), {}, 400);  // référence d'acte obligatoire
    await c.post(P(`/changes/${ch.id}/approve`), { approval_reference: 'Avenant n°1 fictif signé' });
    row = (await c.get(P('/production?date=2026-11-04'))).rows.find((r: any) => r.price_id === price.id);
    expect(row.revised_qty).toBe(120); expect(row.remaining_qty).toBe(15); expect(row.progress).toBeCloseTo(105 / 120);
  });
  it('travaux supplémentaires non approuvés : identifiés et exclus de la facturation', async () => {
    const ts = await c.post(P('/prices/supplementary'), { number: 'FICTIF-TS1', designation: 'TS fictif', unit: 'm3', unit_price: 900 });
    expect(ts.origin).toBe('supplementaire_non_approuve');
    const q = await c.post(P('/r/quantity_entries'), { date: '2026-11-04', price_id: ts.id, quantity: 3 });
    expect(q._warnings.join()).toMatch(/non approuvés/);
    await c.post(P('/quantities/transition'), { ids: [q.id], action: 'accepter', reference: 'PV fictif' });
    const att = await c.post(P('/r/attachments'), { number: 'ATT-TS', period_end: '2026-11-30' });
    await c.post(P(`/attachments/${att.id}/collect`));
    await c.post(P(`/attachments/${att.id}/status`), { status: 'presente' });
    await c.post(P(`/attachments/${att.id}/status`), { status: 'contradictoire_valide', signatory: 'MOE fictif' });
    const s = await c.get(P('/situations/preview?period_end=2026-11-30'));
    expect(s.lines.some((l: any) => l.price_number === 'FICTIF-TS1')).toBe(false);
    expect(s.excluded[0].number).toBe('FICTIF-TS1');
  });
  it('refuse un cycle de dépendances', async () => {
    await c.post(P('/r/dependencies'), { pred_id: t1.id, succ_id: t2.id, type: 'FD' });
    const r = await c.call('POST', P('/r/dependencies'), { pred_id: t2.id, succ_id: t1.id, type: 'FD' });
    expect(r.status).toBe(409); expect(r.body.error).toMatch(/cycle/);
  });
  it('recalcule le planning après un changement de calendrier', async () => {
    const before = await c.get(P('/schedule'));
    const cal = (await c.get(P('/r/calendars')))[0];
    await c.patch(P(`/r/calendars/${cal.id}`), { workdays: '1111100' });
    const after = await c.get(P('/schedule'));
    expect(before.tasks[t2.id].finish).toBe('2026-11-12'); // lundi → samedi : B démarre le samedi 7
    expect(after.tasks[t2.id].finish).toBe('2026-11-13');  // lundi → vendredi
    await c.post(P('/r/calendar_exceptions'), { calendar_id: cal.id, date: '2026-11-04', is_working: false, label: 'Férié fictif' });
    expect((await c.get(P('/schedule'))).tasks[t2.id].finish).toBe('2026-11-16');
  });
  it('rejet d\'un prérequis : tâche non prête, autorisation bloquée sauf dérogation motivée et habilitée', async () => {
    const pr = await c.post(P('/r/prerequisites'), { task_id: t1.id, type: 'fiche_technique', title: 'FT béton fictive', prep_days: 2, review_days: 5 });
    await c.post(P(`/prerequisites/${pr.id}/submit`), { date: '2026-11-02' });
    await c.post(P(`/prerequisites/${pr.id}/review`), { action: 'refus', reviewer_name: 'MOE fictif' }, 400);
    await c.post(P(`/prerequisites/${pr.id}/review`), { action: 'refus', reviewer_name: 'MOE fictif', comments: 'Classe non conforme (fictif)' });
    const rd = await c.get(P(`/tasks/${t1.id}/readiness`));
    expect(rd.ready).toBe(false);
    expect(rd.missing[0].label).toMatch(/refuse/);
    await c.post(P(`/tasks/${t1.id}/authorize`), {}, 409);
    await c.post(P(`/tasks/${t1.id}/progress`), { action: 'start' }, 409);
    // un chef de chantier ne peut pas déroger
    addUser(db, 'chef@test.invalid');
    await c.post(P('/members'), { email: 'chef@test.invalid', role: 'chef_chantier' });
    const chef = await new Client(app).login('chef@test.invalid');
    await chef.post(P(`/tasks/${t1.id}/authorize`), { derogation: true, reason: 'Je veux commencer quand même' }, 403);
    await c.post(P(`/tasks/${t1.id}/authorize`), { derogation: true, reason: 'court' }, 400);
    const ok = await c.post(P(`/tasks/${t1.id}/authorize`), { derogation: true, reason: 'Dérogation écrite du MOE fictif réf. 12 pour démarrer le coffrage' });
    expect(ok.authorization.derogation).toBe(1);
    const audit = await c.get(P('/audit?entity_type=tasks'));
    expect(audit.some((a: any) => a.action === 'start_derogation')).toBe(true);
  });
  it('acceptation avec observations : pas prêt tant que les observations sont ouvertes', async () => {
    const pr = await c.post(P('/r/prerequisites'), { task_id: t2.id, type: 'methode', title: 'Méthode fictive', prep_days: 2, review_days: 5 });
    await c.post(P(`/prerequisites/${pr.id}/submit`), {});
    await c.post(P(`/prerequisites/${pr.id}/review`), { action: 'acceptation_avec_observations', reviewer_name: 'BC fictif', conditions: ['Préciser les étaiements'], proof_reference: 'Visa fictif' });
    let rd = await c.get(P(`/tasks/${t2.id}/readiness`));
    expect(rd.missing.some((m: any) => /observation/.test(m.label))).toBe(true);
    const h = await c.get(P(`/prerequisites/${pr.id}/history`));
    await c.post(P(`/prerequisite_conditions/${h.conditions[0].id}/lift`), { proof_reference: 'Note fictive' });
    rd = await c.get(P(`/tasks/${t2.id}/readiness`));
    expect(rd.missing.some((m: any) => /Méthode/.test(m.label))).toBe(false);
  });
  it('contrôle des droits côté serveur et isolation entre projets', async () => {
    addUser(db, 'lecteur@test.invalid'); addUser(db, 'intrus@test.invalid');
    await c.post(P('/members'), { email: 'lecteur@test.invalid', role: 'lecteur' });
    const lect = await new Client(app).login('lecteur@test.invalid');
    await lect.get(P('/r/prices'));
    await lect.post(P('/r/prices'), { number: 'X', designation: 'X' }, 403);
    await lect.post(P('/quantities/transition'), { ids: [1], action: 'accepter', reference: 'x' }, 403);
    const intrus = await new Client(app).login('intrus@test.invalid');
    await intrus.get(P('/r/prices'), 403);
    expect((await intrus.get('/api/projects')).length).toBe(0);
    const chef = await new Client(app).login('chef@test.invalid');
    const q = await chef.post(P('/r/quantity_entries'), { date: '2026-11-05', price_id: price.id, quantity: 1 });
    await chef.post(P('/quantities/transition'), { ids: [q.id], action: 'accepter', reference: 'x' }, 403);
    await chef.post(P(`/situations/generate`), { period_end: '2026-11-30' }, 403);
    // une écriture sans l'en-tête anti-CSRF est refusée
    const r = await app.inject({ method: 'POST', url: P('/r/lots'), payload: { code: 'Z', name: 'Z' }, headers: { cookie: c.cookie } });
    expect(r.statusCode).toBe(403);
  });
  it('génère les exports Excel et PDF', async () => {
    const x = await c.call('GET', P('/exports/production.xlsx?date=2026-11-04'), undefined, 200);
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    for (const u of ['/exports/prices.xlsx', '/exports/schedule.xlsx']) expect(((await c.call('GET', P(u), undefined, 200)).body as Buffer).subarray(0, 2).toString()).toBe('PK');
    for (const u of ['/exports/report-daily.pdf?date=2026-11-03', '/exports/report-weekly.pdf?date=2026-11-08']) {
      const r = await c.call('GET', P(u), undefined, 200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }
  });
});
