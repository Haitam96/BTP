import { describe, it, expect } from 'vitest';
import { makeApp, Client } from './helpers';
import { seedDemo, DEMO_CODE } from '../server/src/demo/seed';

describe('jeu de démonstration séparé', () => {
  it('se charge, est marqué fictif et alimente tous les écrans', async () => {
    const { app, db } = await makeApp();
    const pid = seedDemo(db, '2026-10-17');
    expect(seedDemo(db, '2026-10-17')).toBe(pid); // idempotent
    const p = db.prepare('SELECT * FROM projects WHERE id=?').get(pid);
    expect(p).toMatchObject({ code: DEMO_CODE, is_demo: 1 });
    const nums = db.prepare('SELECT number FROM prices WHERE project_id=?').all(pid).map((x: any) => x.number);
    expect(nums.every((n: string) => n.startsWith('FICTIF-'))).toBe(true);
    const c = new Client(app); c.cookie = '';
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'conducteur@demo.invalid', password: 'demo-chantier-2026' } });
    c.cookie = String(r.headers['set-cookie']).split(';')[0];
    for (const u of ['/dashboard', '/schedule', '/production', '/preparation', '/charts/scurve', '/charts/workforce', '/charts/progress', '/charts/productivity', '/charts/delays',
      '/charts/submissions', '/charts/purchasing', '/charts/evm', '/charts/cash', '/finance/overview', '/optimisation/suggestions', '/stock', '/audit'])
      await c.get(`/api/p/${pid}${u}`);
    const s = await c.get(`/api/p/${pid}/schedule`);
    expect(s.errors).toEqual([]);
    expect(s.critical_ids.length).toBeGreaterThan(0);
    const sug = await c.get(`/api/p/${pid}/optimisation/suggestions?date=2026-10-17`);
    expect(sug.length).toBeGreaterThan(0);
    expect(sug.every((x: any) => ['observation', 'estimation'].includes(x.evidence_type))).toBe(true);
  });

  it('l\'administrateur démo (mot de passe public) n\'accède ni aux projets réels ni aux comptes', async () => {
    const { app, db } = await makeApp();
    const real = Number(db.prepare(`INSERT INTO projects(code,name,is_demo) VALUES ('REEL-01','Projet réel de test',0)`).run().lastInsertRowid);
    const pid = seedDemo(db, '2026-10-17');
    const c = new Client(app);
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@demo.invalid', password: 'demo-chantier-2026' } });
    c.cookie = String(r.headers['set-cookie']).split(';')[0];
    expect((await c.get('/api/projects')).map((p: any) => p.id)).toEqual([pid]);
    await c.get(`/api/p/${real}`, 403);
    await c.get('/api/admin/users', 403);
    expect((await c.get(`/api/p/${pid}`)).role).toBe('admin_projet');
  });
});
