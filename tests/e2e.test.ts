import { describe, it, expect } from 'vitest';
import { makeApp, setupProject, csv, importPrices } from './helpers';

// Scénario de bout en bout, données FICTIVES (identifiant « FICTIF-E2E-… »).
describe('scénario de bout en bout', () => {
  it('du prix importé à la situation approuvée', async () => {
    const { app, db } = await makeApp();
    const { c, pid } = await setupProject(app, db);
    const P = (s: string) => `/api/p/${pid}${s}`;

    // 1. Importer et confirmer un prix
    const { batch } = await importPrices(c, pid, csv([['N° prix', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'], ['FICTIF-E2E-01', 'Maçonnerie agglos fictive', 'm2', '200', '150,00']]));
    expect(batch.rows[0]).toMatchObject({ number: 'FICTIF-E2E-01', quantity: 200, unit_price: 150, decision: 'accepter' });
    await c.post(P(`/imports/${batch.id}/validate`));
    const price = (await c.get(P('/r/prices')))[0];
    expect(price).toMatchObject({ extraction_status: 'valide', contract_qty: 200, unit_norm: 'm²' });

    // 2. Créer une tâche, la lier au prix, créer ses prérequis
    const zone = await c.post(P('/r/locations'), { type: 'niveau', code: 'RDC', name: 'RDC fictif' });
    const task = await c.post(P('/r/tasks'), { name: 'Maçonnerie RDC', duration_days: 10, location_id: zone.id, duration_source: 'Cadence fictive' });
    await c.post(P('/r/task_prices'), { task_id: task.id, price_id: price.id, allocated_qty: 200 });
    const ft = await c.post(P('/r/prerequisites'), { task_id: task.id, price_id: price.id, type: 'fiche_technique', title: 'FT agglos fictive', prep_days: 3, review_days: 7, margin_days: 1 });
    const appro = await c.post(P('/r/prerequisites'), { task_id: task.id, price_id: price.id, type: 'approvisionnement', title: 'Livraison agglos fictive', needs_submission: false, prep_days: 0, procurement: true, order_processing_days: 2, manufacturing_days: 5, transport_days: 1, reception_control_days: 1 });
    let prep = await c.get(P('/preparation?today=2026-10-15'));
    const couple = prep.couples.find((x: any) => x.price_id === price.id);
    expect(couple).toMatchObject({ target_start: '2026-11-02', calculable: true });
    expect(couple.submission).toBeTruthy(); expect(couple.order).toBeTruthy();
    expect((await c.get(P(`/tasks/${task.id}/readiness`))).ready).toBe(false);

    // 3. Soumettre puis valider la fiche technique ; confirmer l'approvisionnement
    await c.post(P(`/prerequisites/${ft.id}/submit`), { date: '2026-10-16', recipient: 'MOE fictif' });
    await c.post(P(`/prerequisites/${ft.id}/review`), { action: 'acceptation', date: '2026-10-22', reviewer_name: 'MOE fictif', proof_reference: 'Visa fictif n°7' });
    await c.post(P(`/prerequisites/${appro.id}/confirm`), {}, 400);        // justificatif obligatoire
    await c.post(P(`/prerequisites/${appro.id}/confirm`), { proof_reference: 'BL fictif 123', delivery_date: '2026-10-30' });
    const rd = await c.get(P(`/tasks/${task.id}/readiness`));
    expect(rd.ready).toBe(true);

    // 4. Autoriser le démarrage, démarrer
    await c.post(P(`/tasks/${task.id}/authorize`));
    await c.post(P(`/tasks/${task.id}/progress`), { action: 'start', date: '2026-11-02' });

    // 5. Saisir une équipe et une quantité
    const co = await c.post(P('/r/companies'), { name: 'Entreprise fictive' });
    const team = await c.post(P('/r/teams'), { name: 'Équipe fictive', company_id: co.id, trade: 'Maçon' });
    for (const n of ['A', 'B', 'C']) await c.post(P('/r/workers'), { name: `Maçon fictif ${n}`, company_id: co.id, team_id: team.id, trade: 'Maçon' });
    const rep = await c.post(P('/r/daily_reports'), { date: '2026-11-02', weather: 'Beau' });
    const t = await c.post(P(`/reports/${rep.id}/team`), { team_id: team.id, hours_normal: 8 });
    expect(t.added).toBe(3);
    expect((await c.post(P(`/reports/${rep.id}/team`), { team_id: team.id, hours_normal: 8 })).skipped).toBe(3);
    await c.post(P(`/reports/${rep.id}/allocate`), { team_id: team.id, splits: [{ task_id: task.id, price_id: price.id, pct: 100 }] });
    const q = await c.post(P('/r/quantity_entries'), { report_id: rep.id, date: '2026-11-02', price_id: price.id, task_id: task.id, location_id: zone.id, quantity: 24 });

    // 6. Contrôler puis accepter la quantité ; valider le journal
    await c.post(P('/quantities/transition'), { ids: [q.id], action: 'controler' });
    await c.post(P('/quantities/transition'), { ids: [q.id], action: 'accepter', reference: 'Attachement contradictoire fictif n°1' });
    await c.post(P(`/reports/${rep.id}/status`), { status: 'valide' });
    await c.patch(P(`/r/quantity_entries/${q.id}`), { quantity: 30 }, 409);  // quantité acceptée verrouillée

    // 7. Vérifier planning, tableau, graphique
    await c.post(P('/baselines'), { name: 'Référence fictive' }).then((b: any) => c.post(P(`/baselines/${b.id}/approve`), { approval_reference: 'Visa planning fictif' }));
    const s = await c.get(P('/schedule'));
    expect(s.tasks[task.id]).toMatchObject({ es: '2026-11-02', calculable: true });
    expect(s.baseline.name).toBe('Référence fictive');
    const prod = await c.get(P('/production?date=2026-11-02&basis=acceptee'));
    const row = prod.rows[0];
    expect(row).toMatchObject({ accepted_qty: 24, remaining_qty: 176, value_realized: 3600, hours: 24, day_headcount: 3 });
    expect(row.progress).toBeCloseTo(0.12);
    expect(row.productivity).toBe(1);
    expect(row.planned_to_date).toBe(20);                 // 1 jour sur 10 de la référence
    const sc = await c.get(P('/charts/scurve?basis=acceptee'));
    const pt = sc.points.find((x: any) => x.date >= '2026-11-02' && x.realized != null && x.realized > 0);
    expect(pt.realized).toBe(3600);
    const wf = await c.get(P('/charts/workforce'));
    expect(wf.by_day[0]).toMatchObject({ date: '2026-11-02', headcount: 3, hn: 24 });
    expect(wf.inconsistencies.length).toBe(0);

    // 8. Attachement contradictoire puis situation
    const att = await c.post(P('/r/attachments'), { number: 'ATT-FICTIF-01', period_end: '2026-11-30' });
    expect((await c.post(P(`/attachments/${att.id}/collect`))).added).toBe(1);
    await c.post(P(`/attachments/${att.id}/status`), { status: 'presente' });
    await c.post(P(`/attachments/${att.id}/status`), { status: 'contradictoire_valide', signatory: 'MOE fictif' });
    const sit = await c.post(P('/situations/generate'), { period_end: '2026-11-30' });
    expect(sit).toMatchObject({ number: 1, gross_cumulative: 3600, gross_period: 3600 });
    expect(sit.deductions).toEqual([]);                     // aucun paramètre financier validé → rien n'est retenu par supposition
    expect(sit.not_calculated.join()).toMatch(/Retenue de garantie/);
    await c.post(P(`/situations/${sit.id}/approve`), {}, 409); // doit d'abord être soumise
    await c.post(P(`/situations/${sit.id}/submit`));
    await c.post(P(`/situations/${sit.id}/approve`));
    const prod2 = await c.get(P('/production?date=2026-11-30&basis=acceptee'));
    expect(prod2.rows[0]).toMatchObject({ attached_qty: 24, invoiced_amount: 3600 });

    // 9. Pas de refacturation : la situation suivante ne reprend que le delta
    const s2 = await c.get(P('/situations/preview?period_end=2026-12-31'));
    expect(s2.gross_period).toBe(0);
    expect(s2.lines[0]).toMatchObject({ cumulative_qty: 24, previous_qty: 24, period_qty: 0 });
    const pdf = await c.call('GET', P(`/exports/situation/${sit.id}/pdf`), undefined, 200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
