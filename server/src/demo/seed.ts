// Jeu de démonstration SÉPARÉ et FICTIF. Aucune donnée n'est issue d'un marché réel :
// numéros « FICTIF-… », entreprises « Démo … », courriels en .invalid, paramètres marqués « DÉMO ».
import type { DB } from '../lib/db.js';
import { hashPassword } from '../lib/auth.js';
import { toDay, toIso } from '../domain/calendar.js';
import { runSchedule, persistCurrentSchedule } from '../services/planning.js';

export const DEMO_PASSWORD = 'demo-chantier-2026';
export const DEMO_CODE = 'DEMO-FICTIF';

export function seedDemo(db: DB, todayIso = new Date().toISOString().slice(0, 10)) {
  const existing = db.prepare('SELECT id FROM projects WHERE code=?').get(DEMO_CODE) as any;
  if (existing) return existing.id as number;
  const T = toDay(todayIso);
  const monday = T - ((T + 3) % 7);           // lundi de la semaine courante
  const start = toIso(monday - 42);           // démarrage fictif 6 semaines avant
  const d = (off: number) => toIso(toDay(start) + off);

  return db.transaction(() => {
    const users: Record<string, number> = {};
    const mk = (email: string, name: string, sa = 0) => {
      const ex = db.prepare('SELECT id FROM users WHERE email=?').get(email) as any;
      users[email] = ex?.id ?? Number(db.prepare('INSERT INTO users(email,name,password_hash,is_superadmin) VALUES (?,?,?,?)').run(email, name, hashPassword(DEMO_PASSWORD), sa).lastInsertRowid);
      return users[email];
    };
    const admin = mk('admin@demo.invalid', 'Admin Démo', 0); // administrateur du seul projet de démonstration, jamais de la plateforme
    db.prepare("UPDATE users SET is_superadmin=0 WHERE email LIKE '%@demo.invalid'").run();
    const roles: [string, string, string][] = [['conducteur@demo.invalid', 'Conducteur Démo', 'conducteur'], ['chef@demo.invalid', 'Chef de chantier Démo', 'chef_chantier'], ['metreur@demo.invalid', 'Métreur Démo', 'metreur'],
      ['qualite@demo.invalid', 'Qualité Démo', 'qualite'], ['achats@demo.invalid', 'Acheteur Démo', 'acheteur'], ['finance@demo.invalid', 'Finance Démo', 'finance'], ['lecteur@demo.invalid', 'Lecteur Démo', 'lecteur']];
    const pid = Number(db.prepare(`INSERT INTO projects(code,name,is_demo,nature,location,client,contract_reference,currency,price_tax_regime,start_date,contract_duration_days,contract_duration_basis,prep_day_basis,notes)
      VALUES (?,?,1,?,?,?,?,?,?,?,?,?,?,?)`).run(DEMO_CODE, 'DÉMONSTRATION — Chantier fictif (aucune donnée de marché)', 'Bâtiment R+1 fictif (démonstration)', 'Lieu fictif', 'Maître d\'ouvrage fictif',
      'MARCHÉ FICTIF DÉMO', 'MAD', 'HT', start, 240, 'calendaires', 'ouvres', 'Projet de démonstration : toutes les valeurs sont inventées pour illustrer l\'application.').lastInsertRowid);
    db.prepare('INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,?)').run(pid, admin, 'admin_projet');
    for (const [e, n, r] of roles) db.prepare('INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,?)').run(pid, mk(e, n), r);
    const cal = Number(db.prepare(`INSERT INTO calendars(project_id,name,workdays,hours_per_day,status,notes) VALUES (?,?,?,?,?,?)`).run(pid, 'Calendrier démo lun–sam', '1111110', 8, 'a_confirmer', 'Hypothèse de démonstration').lastInsertRowid);
    db.prepare('UPDATE projects SET default_calendar_id=? WHERE id=?').run(cal, pid);

    const ins = (table: string, row: Record<string, unknown>) => Number(db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row) as any[]).lastInsertRowid);
    const lot = (code: string, name: string, order: number, inScope = 1) => ins('lots', { project_id: pid, code, name, sort_order: order, in_scope: inScope });
    const L = { INS: lot('D00', 'Démo — Installation de chantier', 0), GO: lot('D01', 'Démo — Gros œuvre', 1), MAC: lot('D02', 'Démo — Maçonnerie et enduits', 2), ETA: lot('D03', 'Démo — Étanchéité', 3),
      REV: lot('D04', 'Démo — Revêtements', 4), MEN: lot('D05', 'Démo — Menuiseries', 5), PEI: lot('D06', 'Démo — Peinture', 6), RES: lot('D90', 'Démo — Réseaux (hors périmètre, interfaces)', 9, 0) };
    const loc = (type: string, code: string, name: string, parent: number | null = null, o = 0) => ins('locations', { project_id: pid, parent_id: parent, type, code, name, sort_order: o });
    const BA = loc('batiment', 'BAT-A', 'Bâtiment A (fictif)');
    const Z = { FOND: loc('niveau', 'A-FOND', 'Fondations A', BA, 1), RDC: loc('niveau', 'A-RDC', 'RDC A', BA, 2), R1: loc('niveau', 'A-R1', 'R+1 A', BA, 3), TER: loc('niveau', 'A-TER', 'Terrasse A', BA, 4) };

    const docBpu = ins('documents', { project_id: pid, kind: 'BPU', title: 'Bordereau FICTIF de démonstration', reference: 'DEMO-BPU' });
    const vBpu = ins('document_versions', { document_id: docBpu, version_label: '1', status: 'courante', notes: 'Pièce fictive (aucun fichier réel)' });
    const P = (lotId: number, number: string, designation: string, unit: string, unit_norm: string, qty: number | null, pu: number | null, extra: Record<string, unknown> = {}) =>
      ins('prices', { project_id: pid, lot_id: lotId, number, designation, unit, unit_norm, contract_qty: qty, contract_qty_source: qty != null ? 'DQE fictif de démonstration' : null, unit_price: pu, currency: 'MAD', tax_regime: 'HT', origin: 'marche',
        source_doc_version_id: vBpu, source_location: 'Démonstration (aucune pièce réelle)', source_excerpt: 'Valeur fictive', extraction_status: 'valide', confidence: 1, validated_by: admin, validated_at: new Date().toISOString(), ...extra });
    const pr = {
      inst: P(L.INS, 'FICTIF-000', 'DÉMO — Installation et repli de chantier (forfait fictif)', 'Ens', 'forfait', 1, 120000, { price_kind: 'forfait', amount: 120000 }),
      terr: P(L.GO, 'FICTIF-001', 'DÉMO — Fouilles en pleine masse', 'm3', 'm³', 850, 45),
      prop: P(L.GO, 'FICTIF-002', 'DÉMO — Béton de propreté', 'm3', 'm³', 40, 900),
      fond: P(L.GO, 'FICTIF-003', 'DÉMO — Béton armé en fondations (hors acier)', 'm3', 'm³', 180, 1500),
      acier: P(L.GO, 'FICTIF-004', 'DÉMO — Acier HA pour béton armé', 'kg', 'kg', 21000, 16),
      voile: P(L.GO, 'FICTIF-005', 'DÉMO — Béton armé en voiles et poteaux', 'm3', 'm³', 120, 1750),
      dalle: P(L.GO, 'FICTIF-006', 'DÉMO — Plancher dalle pleine ép. fictive', 'm2', 'm²', 900, 420),
      agglo: P(L.MAC, 'FICTIF-007', 'DÉMO — Maçonnerie en agglomérés creux', 'm2', 'm²', 1400, 160),
      enduit: P(L.MAC, 'FICTIF-008', 'DÉMO — Enduit intérieur au mortier', 'm2', 'm²', 2600, 55),
      etanch: P(L.ETA, 'FICTIF-009', 'DÉMO — Étanchéité multicouche terrasse', 'm2', 'm²', 450, 280),
      carr: P(L.REV, 'FICTIF-010', 'DÉMO — Revêtement de sol carrelé', 'm2', 'm²', 780, 230),
      menu: P(L.MEN, 'FICTIF-011', 'DÉMO — Fenêtre aluminium type fictif (quantité absente du bordereau)', 'U', 'u', null, 3800),
      pein: P(L.PEI, 'FICTIF-012', 'DÉMO — Peinture vinylique intérieure', 'm2', 'm²', 2600, null),
    };
    ins('price_milestones', { price_id: pr.inst, label: 'Installation réalisée', pct: 70, rule_source: 'DÉMO — règle fictive', status: 'accepte', achieved_at: d(4), accepted_by: admin, accepted_at: d(5) });
    ins('price_milestones', { price_id: pr.inst, label: 'Repli de chantier', pct: 30, rule_source: 'DÉMO — règle fictive', status: 'a_faire' });

    // Tâches
    const tk = (name: string, lotId: number, locId: number | null, dur: number, extra: Record<string, unknown> = {}) => ins('tasks', { project_id: pid, name, lot_id: lotId, location_id: locId, duration_days: dur, duration_source: 'Durée fictive de démonstration', responsible: 'Conducteur Démo', kind: 'travaux', valued: 1, ...extra });
    const t = {
      inst: tk('Installation de chantier', L.INS, null, 5),
      terr: tk('Terrassements généraux', L.GO, Z.FOND, 8),
      prop: tk('Béton de propreté', L.GO, Z.FOND, 2),
      ferr: tk('Ferraillage fondations', L.GO, Z.FOND, 6),
      insp: tk('Inspection ferraillage avant coulage', L.GO, Z.FOND, 1, { kind: 'controle', valued: 0 }),
      fond: tk('Coulage fondations', L.GO, Z.FOND, 4),
      voileRdc: tk('Voiles et poteaux RDC', L.GO, Z.RDC, 10),
      dalleRdc: tk('Plancher haut RDC', L.GO, Z.RDC, 8),
      voileR1: tk('Voiles et poteaux R+1', L.GO, Z.R1, 10),
      dalleR1: tk('Plancher haut R+1', L.GO, Z.R1, 8),
      res: tk('Réservations et fourreaux réseaux (interface)', L.RES, Z.RDC, 3, { kind: 'interface', valued: 0, out_of_scope: 1, responsible: 'Lot réseaux (hors périmètre)' }),
      maconRdc: tk('Maçonnerie RDC', L.MAC, Z.RDC, 12),
      maconR1: tk('Maçonnerie R+1', L.MAC, Z.R1, 12),
      etan: tk('Étanchéité terrasse', L.ETA, Z.TER, 6),
      enduit: tk('Enduits intérieurs', L.MAC, BA, 15),
      carr: tk('Carrelage', L.REV, BA, 12),
      menu: tk('Pose menuiseries aluminium', L.MEN, BA, 8),
      pein: tk('Peinture intérieure', L.PEI, BA, 12),
      recep: tk('Réception des travaux', L.INS, null, 0, { kind: 'jalon', valued: 0 }),
    };
    const dep = (a: number, b: number, type = 'FD', lag = 0, j?: string) => ins('dependencies', { project_id: pid, pred_id: a, succ_id: b, type, lag_days: lag, justification: j ?? null });
    dep(t.inst, t.terr); dep(t.terr, t.prop); dep(t.prop, t.ferr); dep(t.ferr, t.insp); dep(t.insp, t.fond);
    dep(t.fond, t.voileRdc, 'FD', 2, 'Délai technique HYPOTHÈSE à confirmer (démo)'); dep(t.res, t.dalleRdc, 'FD');
    dep(t.voileRdc, t.dalleRdc); dep(t.dalleRdc, t.voileR1, 'FD', 3, 'Délai technique HYPOTHÈSE à confirmer (démo)'); dep(t.voileR1, t.dalleR1);
    dep(t.dalleRdc, t.maconRdc, 'FD', 5); dep(t.dalleR1, t.maconR1, 'FD', 5); dep(t.dalleR1, t.etan, 'FD', 5);
    dep(t.maconRdc, t.enduit, 'DD', 5); dep(t.maconR1, t.enduit, 'FF', 3); dep(t.enduit, t.carr, 'FD'); dep(t.enduit, t.menu, 'DD', 5);
    dep(t.carr, t.pein, 'DD', 4); dep(t.menu, t.pein, 'FD'); dep(t.pein, t.recep); dep(t.etan, t.recep); dep(t.voileRdc, t.res, 'DD', 2);
    const link = (task: number, price: number, qty: number | null, locId: number | null = null, role = 'production') => ins('task_prices', { task_id: task, price_id: price, allocated_qty: qty, location_id: locId, role });
    link(t.inst, pr.inst, null); link(t.terr, pr.terr, 850, Z.FOND); link(t.prop, pr.prop, 40, Z.FOND);
    link(t.ferr, pr.acier, 9000, Z.FOND); link(t.fond, pr.fond, 180, Z.FOND); link(t.insp, pr.acier, null, Z.FOND, 'reference');
    link(t.voileRdc, pr.voile, 60, Z.RDC); link(t.voileRdc, pr.acier, 5000, Z.RDC); link(t.dalleRdc, pr.dalle, 450, Z.RDC); link(t.dalleRdc, pr.acier, 3500, Z.RDC);
    link(t.voileR1, pr.voile, 60, Z.R1); link(t.voileR1, pr.acier, 2000, Z.R1); link(t.dalleR1, pr.dalle, 450, Z.R1); link(t.dalleR1, pr.acier, 1500, Z.R1);
    link(t.maconRdc, pr.agglo, 700, Z.RDC); link(t.maconR1, pr.agglo, 700, Z.R1); link(t.etan, pr.etanch, 450, Z.TER);
    link(t.enduit, pr.enduit, 2600); link(t.carr, pr.carr, 780); link(t.menu, pr.menu, null); link(t.pein, pr.pein, 2600);

    // Entreprises, équipes, ouvriers, matériel
    const co = ins('companies', { project_id: pid, name: 'Démo Construction (titulaire fictif)', role: 'titulaire' });
    const st = ins('companies', { project_id: pid, name: 'Démo Étanchéité (sous-traitant fictif)', role: 'sous_traitant' });
    const team = (name: string, trade: string) => ins('teams', { project_id: pid, company_id: co, name, trade, foreman: `Chef ${name}`, capacity: 1 });
    const eqF = team('Coffrage A', 'Coffreur'), eqA = team('Ferraillage A', 'Ferrailleur'), eqM = team('Maçonnerie A', 'Maçon');
    const workers: Record<number, number[]> = { [eqF]: [], [eqA]: [], [eqM]: [] };
    let n = 1;
    for (const [tid, trade, cnt] of [[eqF, 'Coffreur', 4], [eqA, 'Ferrailleur', 3], [eqM, 'Maçon', 4]] as [number, string, number][])
      for (let i = 0; i < cnt; i++) workers[tid].push(ins('workers', { project_id: pid, company_id: co, team_id: tid, matricule: `DEMO-${String(n).padStart(3, '0')}`, name: `Ouvrier fictif ${n++}`, trade }));
    const grue = ins('equipment', { project_id: pid, name: 'Grue à tour (démo)', type: 'levage', capacity: 1 });
    ins('resource_assignments', { task_id: t.voileRdc, resource_type: 'equipe', resource_id: eqF, units: 1 });
    ins('resource_assignments', { task_id: t.dalleRdc, resource_type: 'equipe', resource_id: eqF, units: 1 });
    ins('resource_assignments', { task_id: t.maconRdc, resource_type: 'equipe', resource_id: eqM, units: 1 });
    ins('resource_assignments', { task_id: t.maconR1, resource_type: 'equipe', resource_id: eqM, units: 1 });
    ins('resource_assignments', { task_id: t.voileR1, resource_type: 'materiel', resource_id: grue, units: 1 });
    ins('resource_assignments', { task_id: t.dalleRdc, resource_type: 'materiel', resource_id: grue, units: 1 });

    // Planning courant et référence approuvée
    persistCurrentSchedule(db, pid, runSchedule(db, pid));
    const sched = runSchedule(db, pid);
    const bl = ins('baselines', { project_id: pid, name: 'Référence démo initiale', status: 'approuvee', reason: 'Planning fictif de démonstration', approval_reference: 'DÉMO — visa fictif', created_by: admin, approved_by: admin, approved_at: d(0) });
    for (const id of Object.values(t)) ins('baseline_tasks', { baseline_id: bl, task_id: id, start: sched.tasks[id]?.es ?? null, finish: sched.tasks[id]?.finish ?? null, duration_days: (db.prepare('SELECT duration_days FROM tasks WHERE id=?').get(id) as any).duration_days });

    // Préparation
    const preq = (task: number, price: number | null, type: string, title: string, extra: Record<string, unknown>) => ins('prerequisites', { project_id: pid, task_id: task, price_id: price, type, title, responsible: 'Conducteur Démo', recipient: 'Maître d\'œuvre fictif', duration_source: 'Délais fictifs de démonstration — à confirmer', margin_days: 2, ...extra });
    const ftBeton = preq(t.prop, pr.prop, 'fiche_technique', 'Formulation béton (démo)', { prep_days: 5, review_days: 8, status: 'accepte', actual_submission: d(-10), actual_response: d(-2), proof_reference: 'DÉMO — visa fictif n°1' });
    preq(t.ferr, pr.acier, 'plan', 'Plans de ferraillage fondations (démo)', { prep_days: 10, review_days: 10, status: 'accepte', actual_submission: d(-15), actual_response: d(-3), plan_index: 'Indice A (fictif)', proof_reference: 'DÉMO — visa fictif n°2' });
    const ftCarr = preq(t.carr, pr.carr, 'fiche_technique', 'Fiche technique carrelage (démo)', { prep_days: 5, review_days: 10, expected_resubmissions: 1, resubmission_days: 5, status: 'refuse', revision: 0, actual_submission: d(30), actual_response: d(38), blocking_reason: 'Classement d\'usage non conforme (fictif)', next_action: 'Proposer une référence conforme' });
    const echCarr = preq(t.carr, pr.carr, 'echantillon', 'Échantillon et approvisionnement carrelage (démo)', { prep_days: 3, review_days: 5, procurement: 1, order_requires_approval: 1, order_processing_days: 5, manufacturing_days: 20, transport_days: 10, reception_control_days: 2, status: 'brouillon' });
    ins('prerequisite_links', { prerequisite_id: echCarr, depends_on_id: ftCarr });
    preq(t.menu, pr.menu, 'fiche_technique', 'Fiche technique menuiseries aluminium (démo)', { prep_days: 10, review_days: null, status: 'brouillon', next_action: 'Délai de revue à obtenir auprès du maître d\'œuvre' });
    preq(t.etan, pr.etanch, 'fiche_technique', 'Procédé d\'étanchéité et avis technique (démo)', { prep_days: 5, review_days: 10, status: 'accepte_avec_observations', actual_submission: d(20), actual_response: d(32), proof_reference: 'DÉMO — visa avec observations' });
    const obs = db.prepare(`SELECT id FROM prerequisites WHERE project_id=? AND status='accepte_avec_observations'`).get(pid) as any;
    ins('prerequisite_conditions', { prerequisite_id: obs.id, text: 'Fournir le détail des relevés en acrotère (observation fictive)' });
    ins('control_points', { project_id: pid, task_id: t.ferr, blocks_task_id: t.fond, price_id: pr.acier, location_id: Z.FOND, type: 'inspection_avant_recouvrement', title: 'Réception ferraillage fondations avant coulage (démo)', reference_doc: 'Plan de contrôle fictif', status: 'conforme', planned_date: d(19), done_date: d(19), inspector: 'Bureau de contrôle fictif', proof_reference: 'DÉMO — PV fictif' });
    ins('control_points', { project_id: pid, task_id: t.dalleRdc, blocks_task_id: t.dalleRdc, price_id: pr.dalle, location_id: Z.RDC, type: 'point_arret', title: 'Point d\'arrêt : ferraillage plancher RDC (démo)', status: 'a_faire' });
    ins('control_points', { project_id: pid, task_id: t.res, blocks_task_id: t.dalleRdc, location_id: Z.RDC, type: 'inspection_avant_recouvrement', title: 'Contrôle réservations réseaux avant coulage (interface, démo)', status: 'a_faire' });

    // Démarrages réels et journaux passés (jours ouvrés sur 5 semaines)
    const setActual = (id: number, s: string | null, f: string | null) => db.prepare(`UPDATE tasks SET actual_start=?, actual_finish=?, status=? WHERE id=?`).run(s, f, f ? 'termine' : s ? 'en_cours' : 'planifie', id);
    const auth = (id: number) => ins('start_authorizations', { task_id: id, authorized_by: admin, derogation: 0, missing: '[]' });
    for (const id of [t.inst, t.terr, t.prop, t.ferr, t.insp, t.fond, t.voileRdc]) auth(id);
    setActual(t.inst, d(0), d(4)); setActual(t.terr, d(7), d(15)); setActual(t.prop, d(16), d(17)); setActual(t.ferr, d(18), d(23)); setActual(t.insp, d(24), d(24)); setActual(t.fond, d(25), d(30)); setActual(t.voileRdc, d(33), null);

    const metreur = users['metreur@demo.invalid'];
    let attNo = 0;
    const days: number[] = []; for (let off = 0; toDay(start) + off < T; off++) { const wd = (toDay(start) + off + 3) % 7; if (wd < 6) days.push(off); }
    const qtyPlan: Record<number, [number, number, number | null][]> = {}; // jour -> [prix, qté, zone]
    const spread = (from: number, to: number, price: number, total: number, zone: number | null) => { const ds = days.filter(x => x >= from && x <= to); ds.forEach(x => { (qtyPlan[x] ??= []).push([price, Math.round(total / ds.length * 100) / 100, zone]); }); };
    spread(7, 15, pr.terr, 860, Z.FOND); spread(16, 17, pr.prop, 39, Z.FOND); spread(18, 23, pr.acier, 9100, Z.FOND); spread(25, 30, pr.fond, 182, Z.FOND); spread(33, 60, pr.voile, 9 * 4, Z.RDC);
    for (const off of days) {
      const date = d(off);
      const rep = ins('daily_reports', { project_id: pid, date, weather: off % 9 === 4 ? 'Pluie (fictif)' : 'Ensoleillé (fictif)', weather_effect: off % 9 === 4 ? 'Arrêt 2 h terrassement (fictif)' : null, author_id: users['chef@demo.invalid'], status: toDay(date) < T - 3 ? 'valide' : 'brouillon', validated_by: toDay(date) < T - 3 ? admin : null });
      const teamsToday = off < 7 ? [eqM] : off < 18 ? [eqF] : off < 25 ? [eqA, eqF] : [eqF, eqA, eqM];
      const qs = qtyPlan[off] ?? [];
      for (const tid of teamsToday) for (const w of workers[tid]) {
        attNo++;
        const absent = attNo % 23 === 0;
        const unp = off % 9 === 4 ? 2 : 0;
        const a = ins('attendance', { report_id: rep, worker_id: w, company_id: co, team_id: tid, trade: null, headcount: 1, present: absent ? 0 : 1, absence_reason: absent ? 'Maladie (fictif)' : null, hours_normal: absent ? 0 : 8, hours_overtime: !absent && off % 5 === 0 ? 1 : 0, unproductive_hours: absent ? 0 : unp, unproductive_reason: unp ? 'Intempéries' : null });
        if (absent) continue;
        const prod = 8 + (off % 5 === 0 ? 1 : 0) - unp;
        const target = qs.length ? qs[(attNo) % qs.length][0] : null;
        if (target) ins('hour_allocations', { attendance_id: a, price_id: target, hours: prod });
        else ins('hour_allocations', { attendance_id: a, task_id: t.inst, hours: prod });
      }
      for (const [price, q, zone] of qs) {
        const old = toDay(date) < T - 7;
        ins('quantity_entries', { project_id: pid, report_id: rep, date, price_id: price, task_id: null, location_id: zone, quantity: q, unit: null, status: old ? 'acceptee' : 'declaree', declared_by: users['chef@demo.invalid'], accepted_by: old ? metreur : null, accepted_at: old ? date : null, acceptance_reference: old ? 'DÉMO — attachement fictif' : null });
      }
      if (off === 12) ins('report_events', { report_id: rep, type: 'blocage', description: 'Attente de libération d\'emprise côté voie (fictif)', responsible: 'Conducteur Démo', resolved: 1 });
      if (off === days[days.length - 2]) ins('report_events', { report_id: rep, type: 'blocage', description: 'Retard de livraison de coffrages (fictif)', task_id: t.voileRdc, responsible: 'Acheteur Démo', resolved: 0 });
    }
    // unités : renseigner l'unité du prix
    db.prepare('UPDATE quantity_entries SET unit=(SELECT unit FROM prices p WHERE p.id=price_id) WHERE project_id=?').run(pid);
    // tâche liée : rattacher chaque saisie à la tâche de production de sa zone
    db.prepare(`UPDATE quantity_entries SET task_id=(SELECT tp.task_id FROM task_prices tp JOIN tasks t ON t.id=tp.task_id WHERE tp.price_id=quantity_entries.price_id AND coalesce(tp.location_id,t.location_id)=quantity_entries.location_id LIMIT 1) WHERE project_id=?`).run(pid);
    ins('quantity_entries', { project_id: pid, date: d(29), price_id: pr.fond, task_id: t.fond, location_id: Z.FOND, quantity: 3, unit: 'm3', is_rework: 1, status: 'declaree', notes: 'Reprise d\'un ragréage (fictif) — non rémunérable' });

    // Achats et stocks
    const sa = ins('storage_areas', { project_id: pid, name: 'Aire de stockage démo', capacity: 400, capacity_unit: 'm²' });
    const mat = ins('materials', { project_id: pid, code: 'DEMO-MAT-HA', name: 'Acier HA (démo)', unit: 'kg', waste_rate_pct: 3, waste_justification: 'Taux fictif de démonstration', lead_days: 7, min_stock: 2000, storage_area_id: sa });
    ins('material_prices', { material_id: mat, price_id: pr.acier, ratio: 1, ratio_source: 'Même unité (kg)' });
    const matC = ins('materials', { project_id: pid, code: 'DEMO-MAT-CAR', name: 'Carreaux de sol (démo)', unit: 'm2', waste_rate_pct: 5, waste_justification: 'Taux fictif — coupes', lead_days: 35, storage_area_id: sa });
    ins('material_prices', { material_id: matC, price_id: pr.carr, ratio: 1, ratio_source: 'Même unité (m²)' });
    const po = ins('purchase_orders', { project_id: pid, number: 'DEMO-CMD-001', supplier: 'Fournisseur fictif', status: 'livree_partiellement', order_date: d(10), expected_date: d(16), approved_by: admin, approved_at: d(10) });
    const pl = ins('po_lines', { po_id: po, material_id: mat, quantity: 18000, unit_price: 9.5, price_id: pr.acier });
    ins('deliveries', { project_id: pid, po_line_id: pl, date: d(16), qty_delivered: 10000, qty_conform: 9800, qty_rejected: 200, delivery_note: 'BL-DEMO-1', control_notes: 'Barres oxydées refusées (fictif)' });
    ins('deliveries', { project_id: pid, po_line_id: pl, date: d(31), qty_delivered: 6000, qty_conform: null, delivery_note: 'BL-DEMO-2', control_notes: 'Contrôle à réception en attente' });
    ins('stock_moves', { project_id: pid, material_id: mat, type: 'consommation', quantity: 9100, date: d(23), price_id: pr.acier, reason: 'Ferraillage fondations' });
    ins('stock_moves', { project_id: pid, material_id: mat, type: 'perte', quantity: 350, date: d(23), reason: 'Chutes (fictif)' });
    ins('stock_moves', { project_id: pid, material_id: mat, type: 'reservation', quantity: 3000, date: d(32), task_id: t.voileRdc, reason: 'Voiles RDC' });

    // Qualité / sécurité
    ins('nonconformities', { project_id: pid, reference: 'NC-DEMO-01', title: 'Enrobage insuffisant constaté (fictif)', task_id: t.ferr, price_id: pr.acier, location_id: Z.FOND, severity: 'mineure', corrective_action: 'Ajout de cales (fictif)', responsible: 'Chef de chantier Démo', status: 'cloturee', closed_at: d(20), closure_proof: 'DÉMO — photo fictive' });
    ins('nonconformities', { project_id: pid, reference: 'NC-DEMO-02', title: 'Nid de cailloux en pied de voile (fictif)', task_id: t.voileRdc, price_id: pr.voile, location_id: Z.RDC, severity: 'majeure', responsible: 'Qualité Démo', due_date: toIso(T + 5), status: 'ouverte' });
    ins('safety_incidents', { project_id: pid, date: d(14), type: 'situation_dangereuse', description: 'Garde-corps absent en bord de fouille (fictif)', location_id: Z.FOND, action: 'Pose garde-corps', responsible: 'Chef de chantier Démo', status: 'clos', closed_at: d(14) });
    ins('handovers', { project_id: pid, location_id: Z.FOND, from_lot_id: L.GO, to_lot_id: L.RES, support_description: 'Fondations prêtes pour passage des réseaux enterrés (fictif)', status: 'a_faire' });
    ins('doe_items', { project_id: pid, lot_id: L.GO, title: 'Plans de recollement gros œuvre (démo)', requirement_source: 'Exigence fictive', status: 'a_produire', responsible: 'Conducteur Démo' });

    // Finances : paramètres FICTIFS, explicitement marqués comme tels
    ins('finance_params', { project_id: pid, key: 'retenue_garantie_pct', value: 7, source_reference: 'DÉMO — paramètre fictif, ne provient d\'aucun CPS', status: 'valide', validated_by: admin, validated_at: d(0) });
    ins('finance_params', { project_id: pid, key: 'tva_pct', value: 20, source_reference: 'DÉMO — paramètre fictif, ne provient d\'aucun CPS', status: 'valide', validated_by: admin, validated_at: d(0) });
    // Révision et pénalités : exemples FICTIFS, non validés, donc sans effet sur les situations de la démo
    ins('revision_formulas', { project_id: pid, label: 'DÉMO — formule fictive (à ne pas réutiliser)', fixed_part: 0.15, terms: JSON.stringify([{ index: 'IDX-FICTIF-A', weight: 0.5 }, { index: 'IDX-FICTIF-B', weight: 0.35 }]), base_month: d(60).slice(0, 7), month_rule: 'mois_arrete', source_reference: 'DÉMO — formule fictive, ne provient d\'aucun CPS', status: 'a_valider' });
    for (const [code, v0] of [['IDX-FICTIF-A', 100], ['IDX-FICTIF-B', 250]] as const) ins('revision_indices', { project_id: pid, code, month: d(60).slice(0, 7), value: v0, source: 'DÉMO — valeur inventée' });
    ins('penalties', { project_id: pid, reference: 'DÉMO — constat de retard fictif n°1', kind: 'retard', label: 'Retard fictif sur jalon de démonstration', days_late: 3, status: 'constatee', notes: 'Exemple fictif : un constat n\'est jamais déduit sans décision.', created_by: admin });
    ins('cost_budget', { project_id: pid, price_id: pr.terr, lot_id: L.GO, category: 'materiel', amount: 30000, basis: 'Budget fictif' });
    ins('cost_budget', { project_id: pid, price_id: pr.fond, lot_id: L.GO, category: 'materiaux', amount: 200000, basis: 'Budget fictif' });
    ins('cost_budget', { project_id: pid, price_id: pr.acier, lot_id: L.GO, category: 'materiaux', amount: 230000, basis: 'Budget fictif' });
    ins('cost_actuals', { project_id: pid, date: d(15), price_id: pr.terr, lot_id: L.GO, category: 'materiel', amount: 31500, source: 'Facture fictive', reference: 'DEMO-F-01' });
    ins('cost_actuals', { project_id: pid, date: d(30), price_id: pr.fond, lot_id: L.GO, category: 'materiaux', amount: 190000, source: 'Facture fictive', reference: 'DEMO-F-02' });
    ins('cost_actuals', { project_id: pid, date: d(23), price_id: pr.acier, lot_id: L.GO, category: 'materiaux', amount: 93000, source: 'Facture fictive', reference: 'DEMO-F-03' });
    const ch = ins('changes', { project_id: pid, type: 'travaux_supplementaires', reference: 'DEMO-TS-01', title: 'Mur de soutènement complémentaire (fictif)', status: 'en_attente', proposed_cost_impact: 85000, proposed_delay_days: 6, submitted_at: d(28) });
    ins('prices', { project_id: pid, lot_id: L.GO, number: 'FICTIF-TS-01', designation: 'DÉMO — Béton armé mur de soutènement (prix provisoire)', unit: 'm3', unit_norm: 'm³', unit_price: null, currency: 'MAD', origin: 'supplementaire_non_approuve', change_id: ch, extraction_status: 'saisie_manuelle' });
    ins('actions', { project_id: pid, priority: 1, problem: 'Fiche carrelage refusée : approvisionnement à long délai (démo)', evidence: 'Refus du visa fictif ; délai fabrication 20 j + transport 10 j', evidence_type: 'observation', price_refs: 'FICTIF-010', options: 'Soumettre une référence conforme sous 5 j', responsible: 'Conducteur Démo', due_date: toIso(T + 5), status: 'decidee', decision: 'Resoumission avec 2 références alternatives' });
    const issue = (kind: string, title: string, detail: string) => ins('issues', { project_id: pid, kind, title, detail, created_by: admin });
    issue('hypothese', 'Projet entièrement fictif', 'Toutes les données de ce projet sont inventées pour la démonstration.');
    issue('donnee_manquante', 'Quantité du prix FICTIF-011 absente', 'Le bordereau fictif ne donne pas de quantité : avancement non calculable tant qu\'un DQE ne la fournit pas.');
    issue('donnee_manquante', 'PU du prix FICTIF-012 absent', 'Prix absent ≠ gratuit : valeur non calculée.');
    issue('hypothese', 'Délais techniques entre coulage et décoffrage', 'Décalages de 2 à 3 j fictifs : à remplacer par les valeurs des pièces / fabricants.');
    return pid;
  })();
}
