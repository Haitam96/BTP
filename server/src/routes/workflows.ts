import type { FastifyInstance } from 'fastify';
import { projectCtx, requireAction, requireWrite, can, type Ctx } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { WRITE_GROUPS } from '../../../shared/resources.js';
import { runSchedule, persistCurrentSchedule, overloads, readiness, preparationPlan, type Modification } from '../services/planning.js';
import { approveSituation, computeSituation, generateSituation } from '../services/finance.js';
import { toDay, toIso } from '../domain/calendar.js';

const today = () => new Date().toISOString().slice(0, 10);
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
function own(ctx: Ctx, table: string, id: number, expr = 'project_id') {
  const r = ctx.db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) as any;
  if (!r) throw notFound();
  const pid = expr === 'project_id' ? r.project_id : (ctx.db.prepare(expr).get(id) as any)?.pid;
  if (pid !== ctx.pid) throw notFound();
  return r;
}

function applyModifications(ctx: Ctx, mods: Modification[]) {
  const db = ctx.db;
  for (const m of mods) {
    if (m.task_id) {
      own(ctx, 'tasks', m.task_id);
      if (m.duration_days !== undefined) { if (!Number.isInteger(m.duration_days) || m.duration_days < 0) throw bad('Durée invalide'); db.prepare('UPDATE tasks SET duration_days=? WHERE id=?').run(m.duration_days, m.task_id); }
      if (m.constraint_type !== undefined) db.prepare('UPDATE tasks SET constraint_type=?, constraint_date=? WHERE id=?').run(m.constraint_type, m.constraint_date ?? null, m.task_id);
    }
    if (m.dependency_id) {
      own(ctx, 'dependencies', m.dependency_id);
      if (m.remove_dependency) db.prepare('DELETE FROM dependencies WHERE id=?').run(m.dependency_id);
      else if (m.lag_days !== undefined) db.prepare('UPDATE dependencies SET lag_days=? WHERE id=?').run(m.lag_days, m.dependency_id);
    }
    if (m.add_dependency) {
      const a = m.add_dependency; own(ctx, 'tasks', a.pred_id); own(ctx, 'tasks', a.succ_id);
      if (!['FD', 'DD', 'FF', 'DF'].includes(a.type)) throw bad('Type de lien invalide (FD, DD, FF ou DF)');
      if (a.pred_id === a.succ_id) throw bad('Une tâche ne peut pas dépendre d\'elle-même.');
      if (!Number.isInteger(a.lag_days)) throw bad('Décalage : nombre entier de jours ouvrés');
      if (db.prepare('SELECT 1 FROM dependencies WHERE pred_id=? AND succ_id=?').get(a.pred_id, a.succ_id)) throw conflict('Ce lien existe déjà : modifiez-le dans Structure → Dépendances.');
      const ancestor = (x: number, y: number) => { let cur = (db.prepare('SELECT parent_id FROM tasks WHERE id=?').get(y) as any)?.parent_id; while (cur) { if (cur === x) return true; cur = (db.prepare('SELECT parent_id FROM tasks WHERE id=?').get(cur) as any)?.parent_id; } return false; };
      if (ancestor(a.pred_id, a.succ_id) || ancestor(a.succ_id, a.pred_id)) throw bad('Lien impossible entre une tâche récapitulative et l\'une de ses sous-tâches.');
      db.prepare('INSERT INTO dependencies(project_id,pred_id,succ_id,type,lag_days,justification) VALUES (?,?,?,?,?,?)').run(ctx.pid, a.pred_id, a.succ_id, a.type, a.lag_days, 'ajout par révision / scénario');
    }
  }
}

export function compareSchedules(base: ReturnType<typeof runSchedule>, alt: ReturnType<typeof runSchedule>, names: Map<number, string>) {
  const moved: any[] = [];
  for (const [id, r] of Object.entries(alt.tasks)) {
    const b = base.tasks[Number(id)];
    if (!b || r.summary) continue;
    if (b.es !== r.es || b.finish !== r.finish) moved.push({ id: Number(id), name: names.get(Number(id)), from_start: b.es, to_start: r.es, from_finish: b.finish, to_finish: r.finish, critical_before: b.critical, critical_after: r.critical });
  }
  const delta = base.project_finish && alt.project_finish ? toDay(alt.project_finish) - toDay(base.project_finish) : null;
  return { finish_before: base.project_finish, finish_after: alt.project_finish, finish_delta_calendar_days: delta, moved, errors: alt.errors, warnings: alt.warnings,
    critical_before: base.critical_ids, critical_after: alt.critical_ids };
}

export default async function workflowRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const names = (pid: number) => new Map((db.prepare('SELECT id,name FROM tasks WHERE project_id=?').all(pid) as any[]).map(t => [t.id, t.name]));

  // ───────── Planning ─────────
  app.get('/api/p/:pid/schedule', async (req) => {
    const ctx = projectCtx(req); const q = req.query as any;
    const res = runSchedule(db, ctx.pid, [], { statusDate: isDate(q.status_date) ? q.status_date : null });
    const bl = db.prepare(`SELECT * FROM baselines WHERE project_id=? AND status='approuvee' ORDER BY approved_at DESC, id DESC LIMIT 1`).get(ctx.pid) as any;
    const blTasks = bl ? db.prepare('SELECT * FROM baseline_tasks WHERE baseline_id=?').all(bl.id) : [];
    return { ...res, overloads: overloads(db, ctx.pid, res), baseline: bl ?? null, baseline_tasks: blTasks,
      overload_note: 'Le chemin critique est calculé sans nivellement : les surcharges ci-dessous signifient que le planning n\'est pas réalisable en l\'état avec les ressources déclarées.' };
  });
  app.post('/api/p/:pid/schedule/recalculate', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.planning);
    const res = runSchedule(db, ctx.pid);
    if (res.errors.some(e => e.type === 'cycle' || e.type === 'parametre')) throw conflict(res.errors.map(e => e.message).join(' ; '));
    db.transaction(() => persistCurrentSchedule(db, ctx.pid, res))();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'schedule_recalculate', after: { finish: res.project_finish } });
    return res;
  });
  app.post('/api/p/:pid/schedule/preview', async (req) => {
    const ctx = projectCtx(req);
    const mods = ((req.body as any)?.modifications ?? []) as Modification[];
    return compareSchedules(runSchedule(db, ctx.pid), runSchedule(db, ctx.pid, mods), names(ctx.pid));
  });
  app.post('/api/p/:pid/schedule/apply', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'revise_schedule');
    const { modifications, reason } = (req.body ?? {}) as any;
    if (!reason || String(reason).trim().length < 5) throw bad('Motif de la révision obligatoire');
    const mods = (modifications ?? []) as Modification[];
    const base = runSchedule(db, ctx.pid); const alt = runSchedule(db, ctx.pid, mods);
    if (alt.errors.some(e => e.type === 'cycle')) throw conflict('Révision refusée : cycle de dépendances');
    const impact = compareSchedules(base, alt, names(ctx.pid));
    db.transaction(() => {
      applyModifications(ctx, mods);
      persistCurrentSchedule(db, ctx.pid, runSchedule(db, ctx.pid));
      db.prepare('INSERT INTO schedule_revisions(project_id,reason,changes,impact,created_by) VALUES (?,?,?,?,?)').run(ctx.pid, reason, JSON.stringify(mods), JSON.stringify(impact), ctx.user.id);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'schedule_revision', after: { mods, finish: impact.finish_after }, reason });
    return impact;
  });
  app.get('/api/p/:pid/schedule/revisions', async (req) => {
    const ctx = projectCtx(req);
    return db.prepare('SELECT r.*, u.name user_name FROM schedule_revisions r LEFT JOIN users u ON u.id=r.created_by WHERE project_id=? ORDER BY id DESC').all(ctx.pid);
  });
  app.post('/api/p/:pid/baselines', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.planning);
    const { name, reason } = (req.body ?? {}) as any;
    if (!name) throw bad('Nom obligatoire');
    const res = runSchedule(db, ctx.pid);
    if (res.errors.length) throw conflict(`Planning non calculable : ${res.errors.map(e => e.message).join(' ; ')}`);
    const bid = db.transaction(() => {
      const id = Number(db.prepare('INSERT INTO baselines(project_id,name,reason,created_by) VALUES (?,?,?,?)').run(ctx.pid, name, reason ?? null, ctx.user.id).lastInsertRowid);
      const ins = db.prepare('INSERT INTO baseline_tasks(baseline_id,task_id,start,finish,duration_days) VALUES (?,?,?,?,?)');
      for (const t of db.prepare('SELECT id,duration_days FROM tasks WHERE project_id=?').all(ctx.pid) as any[]) ins.run(id, t.id, res.tasks[t.id]?.es ?? null, res.tasks[t.id]?.finish ?? null, t.duration_days);
      return id;
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'baseline_create', entityType: 'baselines', entityId: bid });
    return db.prepare('SELECT * FROM baselines WHERE id=?').get(bid);
  });
  app.post('/api/p/:pid/baselines/:id/approve', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'approve_baseline');
    const id = Number((req.params as any).id); const b = own(ctx, 'baselines', id);
    if (b.status !== 'brouillon') throw conflict('Seule une référence en brouillon peut être approuvée');
    const { approval_reference } = (req.body ?? {}) as any;
    if (!approval_reference) throw bad('Référence d\'approbation obligatoire (ex. visa du planning par le maître d\'œuvre)');
    db.transaction(() => {
      db.prepare(`UPDATE baselines SET status='archivee' WHERE project_id=? AND status='approuvee'`).run(ctx.pid);
      db.prepare(`UPDATE baselines SET status='approuvee', approved_by=?, approved_at=datetime('now'), approval_reference=? WHERE id=?`).run(ctx.user.id, approval_reference, id);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'baseline_approve', entityType: 'baselines', entityId: id, after: { approval_reference } });
    return { ok: true };
  });

  // ───────── Préparation ─────────
  app.get('/api/p/:pid/preparation', async (req) => {
    const ctx = projectCtx(req); const q = req.query as any;
    return preparationPlan(db, ctx.pid, isDate(q.today) ? q.today : today());
  });
  const prereqOwn = (ctx: Ctx, id: number) => own(ctx, 'prerequisites', id);
  app.post('/api/p/:pid/prerequisites/:id/submit', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.preparation);
    const id = Number((req.params as any).id); const p = prereqOwn(ctx, id);
    const b = (req.body ?? {}) as any; const date = isDate(b.date) ? b.date : today();
    if (!p.needs_submission) throw bad('Ce prérequis n\'est pas soumis à approbation : utilisez « confirmer »');
    if (!['brouillon', 'refuse', 'a_resoumettre'].includes(p.status)) throw conflict(`Soumission impossible depuis le statut « ${p.status} »`);
    const revision = p.status === 'brouillon' && !p.actual_submission ? p.revision : p.revision + 1;
    const due = p.review_days != null ? toIso(toDay(date) + p.review_days) : null;
    db.transaction(() => {
      db.prepare(`UPDATE prerequisites SET status='soumis', revision=?, actual_submission=?, due_response=?, actual_response=NULL, recipient=coalesce(?,recipient) WHERE id=?`).run(revision, date, due, b.recipient ?? null, id);
      db.prepare('INSERT INTO submissions(prerequisite_id,revision,action,date,by_user,recipient,comments,file_id) VALUES (?,?,?,?,?,?,?,?)').run(id, revision, 'soumission', date, ctx.user.id, b.recipient ?? p.recipient, b.comments ?? null, b.file_id ?? null);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'prerequisite_submit', entityType: 'prerequisites', entityId: id, after: { revision, date } });
    return db.prepare('SELECT * FROM prerequisites WHERE id=?').get(id);
  });
  app.post('/api/p/:pid/prerequisites/:id/review', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'review_submission');
    const id = Number((req.params as any).id); const p = prereqOwn(ctx, id);
    const b = (req.body ?? {}) as any; const date = isDate(b.date) ? b.date : today();
    const map: Record<string, string> = { mise_en_examen: 'en_examen', acceptation: 'accepte', acceptation_avec_observations: 'accepte_avec_observations', refus: 'refuse', demande_resoumission: 'a_resoumettre' };
    const next = map[b.action]; if (!next) throw bad('Action de revue invalide');
    if (!['soumis', 'en_examen'].includes(p.status)) throw conflict('Le document doit être soumis ou en examen');
    if (!b.reviewer_name) throw bad('Indiquez l\'intervenant ayant rendu l\'avis (l\'application enregistre son visa, elle ne le remplace pas)');
    if ((b.action === 'refus' || b.action === 'demande_resoumission') && !b.comments) throw bad('Motif obligatoire pour un refus ou une demande de resoumission');
    const conditions: string[] = Array.isArray(b.conditions) ? b.conditions.filter((x: string) => String(x).trim()) : [];
    if (b.action === 'acceptation_avec_observations' && !conditions.length) throw bad('Listez les observations à lever');
    db.transaction(() => {
      db.prepare(`UPDATE prerequisites SET status=?, actual_response=CASE WHEN ?<>'en_examen' THEN ? ELSE actual_response END, proof_reference=coalesce(?,proof_reference), proof_file_id=coalesce(?,proof_file_id) WHERE id=?`).run(next, next, date, b.proof_reference ?? null, b.file_id ?? null, id);
      db.prepare('INSERT INTO submissions(prerequisite_id,revision,action,date,by_user,reviewer_name,comments,file_id) VALUES (?,?,?,?,?,?,?,?)').run(id, p.revision, b.action, date, ctx.user.id, b.reviewer_name, b.comments ?? null, b.file_id ?? null);
      for (const c of conditions) db.prepare('INSERT INTO prerequisite_conditions(prerequisite_id,text) VALUES (?,?)').run(id, c);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `prerequisite_${b.action}`, entityType: 'prerequisites', entityId: id, after: b });
    return db.prepare('SELECT * FROM prerequisites WHERE id=?').get(id);
  });
  app.post('/api/p/:pid/prerequisites/:id/confirm', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.preparation.concat('acheteur'));
    const id = Number((req.params as any).id); const p = prereqOwn(ctx, id);
    const b = (req.body ?? {}) as any;
    if (p.needs_submission) throw bad('Ce prérequis exige une approbation : passez par la soumission et la revue');
    if (!b.proof_reference && !b.file_id) throw bad('Justificatif obligatoire (bon de livraison, PV, constat…)');
    db.prepare(`UPDATE prerequisites SET status='accepte', actual_response=?, proof_reference=coalesce(?,proof_reference), proof_file_id=coalesce(?,proof_file_id), delivery_date=coalesce(?,delivery_date) WHERE id=?`)
      .run(isDate(b.date) ? b.date : today(), b.proof_reference ?? null, b.file_id ?? null, isDate(b.delivery_date) ? b.delivery_date : null, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'prerequisite_confirm', entityType: 'prerequisites', entityId: id, after: b });
    return db.prepare('SELECT * FROM prerequisites WHERE id=?').get(id);
  });
  app.get('/api/p/:pid/prerequisites/:id/history', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); prereqOwn(ctx, id);
    return { submissions: db.prepare('SELECT s.*, u.name user_name FROM submissions s LEFT JOIN users u ON u.id=s.by_user WHERE prerequisite_id=? ORDER BY id').all(id), conditions: db.prepare('SELECT * FROM prerequisite_conditions WHERE prerequisite_id=?').all(id) };
  });
  app.post('/api/p/:pid/prerequisite_conditions/:id/lift', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'review_submission');
    const id = Number((req.params as any).id);
    own(ctx, 'prerequisite_conditions', id, 'SELECT p.project_id pid FROM prerequisite_conditions c JOIN prerequisites p ON p.id=c.prerequisite_id WHERE c.id=?');
    const b = (req.body ?? {}) as any; if (!b.proof_reference) throw bad('Justificatif de levée obligatoire');
    db.prepare(`UPDATE prerequisite_conditions SET status='levee', closed_by=?, closed_at=datetime('now'), proof_reference=? WHERE id=?`).run(ctx.user.id, b.proof_reference, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'condition_lift', entityType: 'prerequisite_conditions', entityId: id, after: b });
    return { ok: true };
  });
  app.get('/api/p/:pid/tasks/:id/readiness', async (req) => { const ctx = projectCtx(req); const id = Number((req.params as any).id); own(ctx, 'tasks', id); return readiness(db, id); });
  app.post('/api/p/:pid/tasks/:id/authorize', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'authorize_start');
    const id = Number((req.params as any).id); own(ctx, 'tasks', id);
    const b = (req.body ?? {}) as any; const r = readiness(db, id);
    if (!r.ready) {
      if (!b.derogation) throw conflict('Tâche non prête : prérequis manquants', { missing: r.missing });
      requireAction(ctx, 'derogation');
      if (!b.reason || String(b.reason).trim().length < 15) throw bad('Dérogation : motif détaillé obligatoire (15 caractères min.)');
    }
    db.transaction(() => {
      db.prepare('INSERT INTO start_authorizations(task_id,authorized_by,derogation,reason,missing) VALUES (?,?,?,?,?)').run(id, ctx.user.id, r.ready ? 0 : 1, b.reason ?? null, JSON.stringify(r.missing));
      db.prepare(`UPDATE tasks SET status='autorise' WHERE id=? AND status IN ('a_planifier','planifie','pret')`).run(id);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: r.ready ? 'start_authorize' : 'start_derogation', entityType: 'tasks', entityId: id, after: { missing: r.missing }, reason: b.reason });
    return readiness(db, id);
  });
  app.post('/api/p/:pid/tasks/:id/progress', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.journal);
    const id = Number((req.params as any).id); const t = own(ctx, 'tasks', id);
    const b = (req.body ?? {}) as any; const date = isDate(b.date) ? b.date : today();
    if (b.action === 'start') {
      const auth = db.prepare('SELECT 1 FROM start_authorizations WHERE task_id=? AND revoked_at IS NULL').get(id);
      if (!auth && t.kind === 'travaux') throw conflict('Démarrage non autorisé : contrôlez les prérequis puis autorisez le démarrage');
      db.prepare(`UPDATE tasks SET actual_start=?, status='en_cours' WHERE id=?`).run(date, id);
    } else if (b.action === 'finish') {
      if (!t.actual_start) throw conflict('Début réel non renseigné');
      if (date < t.actual_start) throw bad('Fin antérieure au début');
      db.prepare(`UPDATE tasks SET actual_finish=?, status='termine' WHERE id=?`).run(date, id);
    } else if (b.action === 'suspend') db.prepare(`UPDATE tasks SET status='suspendu' WHERE id=?`).run(id);
    else throw bad('Action invalide');
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `task_${b.action}`, entityType: 'tasks', entityId: id, after: { date } });
    return db.prepare('SELECT * FROM tasks WHERE id=?').get(id);
  });

  // ───────── Journal ─────────
  app.get('/api/p/:pid/reports/by-date/:date', async (req) => {
    const ctx = projectCtx(req); const date = (req.params as any).date; if (!isDate(date)) throw bad('Date invalide');
    const r = db.prepare('SELECT * FROM daily_reports WHERE project_id=? AND date=?').get(ctx.pid, date) as any;
    if (!r) return null;
    const attendance = db.prepare('SELECT a.*, w.name worker_name, t.name team_name, c.name company_name, (SELECT coalesce(sum(hours),0) FROM hour_allocations h WHERE h.attendance_id=a.id) allocated FROM attendance a LEFT JOIN workers w ON w.id=a.worker_id LEFT JOIN teams t ON t.id=a.team_id LEFT JOIN companies c ON c.id=coalesce(a.company_id,w.company_id) WHERE report_id=? ORDER BY a.id').all(r.id);
    return { ...r, attendance,
      allocations: db.prepare('SELECT h.* FROM hour_allocations h JOIN attendance a ON a.id=h.attendance_id WHERE a.report_id=?').all(r.id),
      quantities: db.prepare('SELECT q.*, p.number, p.designation, p.unit price_unit FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.project_id=? AND q.date=? ORDER BY q.id').all(ctx.pid, date),
      equipment: db.prepare('SELECT * FROM report_equipment WHERE report_id=?').all(r.id),
      events: db.prepare('SELECT * FROM report_events WHERE report_id=?').all(r.id),
      deliveries: db.prepare('SELECT d.*, m.name material FROM deliveries d JOIN po_lines pl ON pl.id=d.po_line_id JOIN materials m ON m.id=pl.material_id WHERE d.project_id=? AND d.date=?').all(ctx.pid, date),
      photos: db.prepare(`SELECT * FROM files WHERE project_id=? AND entity_type='daily_reports' AND entity_id=?`).all(ctx.pid, r.id),
      history: db.prepare(`SELECT a.action, a.at, u.name, a.reason FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.project_id=? AND ((a.entity_type='daily_reports' AND a.entity_id=?) OR (a.entity_type IN ('attendance','report_events','report_equipment') AND json_extract(coalesce(a.after_json,a.before_json),'$.report_id')=?)) ORDER BY a.id DESC LIMIT 100`).all(ctx.pid, r.id, r.id),
    };
  });
  app.post('/api/p/:pid/reports/:id/team', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.journal);
    const id = Number((req.params as any).id); const r = own(ctx, 'daily_reports', id);
    if (r.status === 'valide') throw conflict('Journal validé');
    const b = (req.body ?? {}) as any; const team = own(ctx, 'teams', Number(b.team_id));
    const workers = db.prepare('SELECT * FROM workers WHERE team_id=? AND active=1').all(team.id) as any[];
    let added = 0, skipped = 0;
    db.transaction(() => {
      for (const w of workers) {
        const dup = db.prepare('SELECT 1 FROM attendance a JOIN daily_reports d ON d.id=a.report_id WHERE a.worker_id=? AND d.date=?').get(w.id, r.date);
        if (dup) { skipped++; continue; }
        db.prepare('INSERT INTO attendance(report_id,worker_id,company_id,team_id,trade,headcount,present,hours_normal,hours_overtime,location_id) VALUES (?,?,?,?,?,1,1,?,?,?)').run(id, w.id, w.company_id, team.id, w.trade ?? team.trade, Number(b.hours_normal ?? 0), Number(b.hours_overtime ?? 0), b.location_id ?? null);
        added++;
      }
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'attendance_team', entityType: 'daily_reports', entityId: id, after: { team: team.id, added, skipped } });
    return { added, skipped, note: skipped ? `${skipped} ouvrier(s) déjà pointé(s) ce jour, non dupliqué(s)` : undefined };
  });
  app.post('/api/p/:pid/reports/:id/allocate', async (req) => {
    // Répartit les heures productives d'une équipe sur plusieurs tâches/prix selon des pourcentages, sans double comptage
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.journal);
    const id = Number((req.params as any).id); const r = own(ctx, 'daily_reports', id);
    if (r.status === 'valide') throw conflict('Journal validé');
    const b = (req.body ?? {}) as any; const splits = (b.splits ?? []) as { task_id?: number; price_id?: number; pct: number }[];
    const tot = splits.reduce((s, x) => s + Number(x.pct), 0);
    if (!splits.length || Math.abs(tot - 100) > 0.01) throw bad('La répartition doit totaliser 100 %');
    for (const s of splits) { if (s.task_id) own(ctx, 'tasks', s.task_id); if (s.price_id) own(ctx, 'prices', s.price_id); }
    const rows = db.prepare(`SELECT * FROM attendance WHERE report_id=? AND present=1 ${b.team_id ? 'AND team_id=' + Number(b.team_id) : ''}`).all(id) as any[];
    db.transaction(() => {
      for (const a of rows) {
        db.prepare('DELETE FROM hour_allocations WHERE attendance_id=?').run(a.id);
        const prod = (a.hours_normal + a.hours_overtime - a.unproductive_hours) * a.headcount;
        for (const s of splits) db.prepare('INSERT INTO hour_allocations(attendance_id,task_id,price_id,hours) VALUES (?,?,?,?)').run(a.id, s.task_id ?? null, s.price_id ?? null, Math.round(prod * s.pct) / 100);
      }
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'hours_allocate', entityType: 'daily_reports', entityId: id, after: b });
    return { rows: rows.length };
  });
  app.post('/api/p/:pid/reports/:id/status', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const r = own(ctx, 'daily_reports', id);
    const b = (req.body ?? {}) as any;
    if (b.status === 'soumis') { requireWrite(ctx, WRITE_GROUPS.journal); if (r.status !== 'brouillon') throw conflict('Déjà soumis'); }
    else if (b.status === 'valide') { requireAction(ctx, 'validate_report'); if (r.status === 'valide') throw conflict('Déjà validé'); }
    else if (b.status === 'brouillon') { requireAction(ctx, 'validate_report'); if (!b.reason || String(b.reason).length < 5) throw bad('Motif de réouverture obligatoire'); }
    else throw bad('Statut invalide');
    db.prepare(`UPDATE daily_reports SET status=?, validated_by=CASE WHEN ?='valide' THEN ? ELSE validated_by END, validated_at=CASE WHEN ?='valide' THEN datetime('now') ELSE validated_at END WHERE id=?`).run(b.status, b.status, ctx.user.id, b.status, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `report_${b.status}`, entityType: 'daily_reports', entityId: id, reason: b.reason });
    return db.prepare('SELECT * FROM daily_reports WHERE id=?').get(id);
  });

  // ───────── Quantités ─────────
  app.post('/api/p/:pid/quantities/transition', async (req) => {
    const ctx = projectCtx(req); const b = (req.body ?? {}) as any;
    const ids: number[] = (b.ids ?? []).map(Number);
    if (!ids.length) throw bad('Aucune quantité sélectionnée');
    const rules: Record<string, { from: string[]; to: string; action: any }> = {
      controler: { from: ['declaree'], to: 'controlee', action: 'control_quantity' },
      accepter: { from: ['declaree', 'controlee'], to: 'acceptee', action: 'accept_quantity' },
      refuser: { from: ['declaree', 'controlee'], to: 'refusee', action: 'control_quantity' },
    };
    const rule = rules[b.action]; if (!rule) throw bad('Action invalide');
    requireAction(ctx, rule.action);
    if (b.action === 'accepter' && !b.reference) throw bad('Référence d\'acceptation obligatoire (attachement contradictoire, visa, PV…)');
    if (b.action === 'refuser' && !b.reason) throw bad('Motif de refus obligatoire');
    const done: number[] = []; const rejected: { id: number; why: string }[] = [];
    db.transaction(() => {
      for (const id of ids) {
        const q = own(ctx, 'quantity_entries', id);
        if (!rule.from.includes(q.status)) { rejected.push({ id, why: `statut « ${q.status} »` }); continue; }
        if (q.attachment_id) { rejected.push({ id, why: 'déjà attachée' }); continue; }
        if (b.action === 'controler') db.prepare(`UPDATE quantity_entries SET status='controlee', controlled_by=?, controlled_at=datetime('now') WHERE id=?`).run(ctx.user.id, id);
        if (b.action === 'accepter') db.prepare(`UPDATE quantity_entries SET status='acceptee', accepted_by=?, accepted_at=datetime('now'), acceptance_reference=? WHERE id=?`).run(ctx.user.id, b.reference, id);
        if (b.action === 'refuser') db.prepare(`UPDATE quantity_entries SET status='refusee', refusal_reason=?, controlled_by=?, controlled_at=datetime('now') WHERE id=?`).run(b.reason, ctx.user.id, id);
        audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `quantity_${b.action}`, entityType: 'quantity_entries', entityId: id, before: q, reason: b.reason ?? b.reference });
        done.push(id);
      }
    })();
    return { done, rejected };
  });
  app.post('/api/p/:pid/quantities/:id/correct', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'accept_quantity');
    const id = Number((req.params as any).id); const q = own(ctx, 'quantity_entries', id);
    const b = (req.body ?? {}) as any;
    if (q.attachment_id) throw conflict('Quantité attachée : la correction se fait dans l\'attachement suivant');
    if (!b.reason) throw bad('Motif de correction obligatoire');
    const nq = Number(b.quantity); if (!(nq > 0)) throw bad('Nouvelle quantité positive attendue');
    const newId = db.transaction(() => {
      db.prepare(`UPDATE quantity_entries SET status='refusee', refusal_reason=? WHERE id=?`).run(`Corrigée : ${b.reason}`, id);
      return Number(db.prepare(`INSERT INTO quantity_entries(project_id,report_id,date,price_id,task_id,location_id,quantity,unit,is_rework,status,measurement_detail,declared_by,notes) VALUES (?,?,?,?,?,?,?,?,?,'declaree',?,?,?)`)
        .run(ctx.pid, q.report_id, q.date, q.price_id, q.task_id, q.location_id, nq, q.unit, q.is_rework, b.measurement_detail ?? q.measurement_detail, ctx.user.id, `Correction de la saisie #${id}`).lastInsertRowid);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'quantity_correct', entityType: 'quantity_entries', entityId: id, after: { new_id: newId, quantity: nq }, reason: b.reason });
    return { new_id: newId };
  });
  app.post('/api/p/:pid/milestones/:id/:action', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const action = (req.params as any).action;
    const m = own(ctx, 'price_milestones', id, 'SELECT p.project_id pid FROM price_milestones m JOIN prices p ON p.id=m.price_id WHERE m.id=?');
    const b = (req.body ?? {}) as any;
    if (m.situation_id) throw conflict('Jalon déjà facturé');
    if (action === 'declare') { requireWrite(ctx, WRITE_GROUPS.journal.concat('metreur')); db.prepare(`UPDATE price_milestones SET status='declare', achieved_at=? WHERE id=?`).run(isDate(b.date) ? b.date : today(), id); }
    else if (action === 'accept') { requireAction(ctx, 'accept_quantity'); if (m.status !== 'declare') throw conflict('Le jalon doit être déclaré'); if (!b.reference) throw bad('Référence d\'acceptation obligatoire'); db.prepare(`UPDATE price_milestones SET status='accepte', accepted_by=?, accepted_at=datetime('now'), rule_source=coalesce(rule_source,?) WHERE id=?`).run(ctx.user.id, b.reference, id); }
    else if (action === 'reset') { requireAction(ctx, 'accept_quantity'); db.prepare(`UPDATE price_milestones SET status='a_faire', achieved_at=NULL, accepted_by=NULL, accepted_at=NULL WHERE id=?`).run(id); }
    else throw bad('Action invalide');
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `milestone_${action}`, entityType: 'price_milestones', entityId: id, after: b });
    return db.prepare('SELECT * FROM price_milestones WHERE id=?').get(id);
  });

  // ───────── Attachements et situations ─────────
  app.get('/api/p/:pid/attachments/:id/lines', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); own(ctx, 'attachments', id);
    return {
      lines: db.prepare(`SELECT p.id price_id, p.number, p.designation, p.unit, p.unit_price, sum(q.quantity) qty, sum(q.quantity)*p.unit_price amount, count(*) entries FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.attachment_id=? GROUP BY p.id ORDER BY p.id`).all(id),
      entries: db.prepare('SELECT q.*, p.number FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.attachment_id=? ORDER BY q.date').all(id),
    };
  });
  app.post('/api/p/:pid/attachments/:id/collect', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.finance);
    const id = Number((req.params as any).id); const a = own(ctx, 'attachments', id);
    if (a.status !== 'brouillon') throw conflict('Attachement non modifiable (statut ' + a.status + ')');
    const info = db.prepare(`UPDATE quantity_entries SET attachment_id=? WHERE project_id=? AND attachment_id IS NULL AND status='acceptee' AND is_rework=0 AND date<=? ${a.period_start ? 'AND date>=?' : ''}`)
      .run(id, ctx.pid, a.period_end, ...(a.period_start ? [a.period_start] : []));
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'attachment_collect', entityType: 'attachments', entityId: id, after: { count: info.changes } });
    return { added: info.changes, note: 'Seules les quantités acceptées, non reprises et non encore attachées sont reprises : aucune quantité ne peut figurer dans deux attachements.' };
  });
  app.post('/api/p/:pid/attachments/:id/remove-entry', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.finance);
    const id = Number((req.params as any).id); const a = own(ctx, 'attachments', id);
    if (a.status !== 'brouillon') throw conflict('Attachement non modifiable');
    db.prepare('UPDATE quantity_entries SET attachment_id=NULL WHERE id=? AND attachment_id=?').run(Number((req.body as any)?.entry_id), id);
    return { ok: true };
  });
  app.post('/api/p/:pid/attachments/:id/status', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const a = own(ctx, 'attachments', id);
    const b = (req.body ?? {}) as any;
    const allowed: Record<string, string[]> = { presente: ['brouillon', 'conteste'], contradictoire_valide: ['presente'], conteste: ['presente'], brouillon: ['conteste', 'presente'] };
    if (!allowed[b.status]?.includes(a.status)) throw conflict(`Passage ${a.status} → ${b.status} interdit`);
    if (b.status === 'contradictoire_valide') {
      requireAction(ctx, 'validate_attachment');
      if (!b.signatory) throw bad('Signataire contradictoire obligatoire (représentant du maître d\'ouvrage / maître d\'œuvre)');
      const n = (db.prepare('SELECT count(*) n FROM quantity_entries WHERE attachment_id=?').get(id) as any).n; if (!n) throw conflict('Attachement vide');
    } else requireWrite(ctx, WRITE_GROUPS.finance);
    db.prepare(`UPDATE attachments SET status=?, counterpart_signatory=coalesce(?,counterpart_signatory), validated_by=CASE WHEN ?='contradictoire_valide' THEN ? ELSE validated_by END, validated_at=CASE WHEN ?='contradictoire_valide' THEN datetime('now') ELSE validated_at END WHERE id=?`)
      .run(b.status, b.signatory ?? null, b.status, ctx.user.id, b.status, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `attachment_${b.status}`, entityType: 'attachments', entityId: id, after: b });
    return db.prepare('SELECT * FROM attachments WHERE id=?').get(id);
  });
  app.get('/api/p/:pid/situations/preview', async (req) => {
    const ctx = projectCtx(req); const q = req.query as any; if (!isDate(q.period_end)) throw bad('Date d\'arrêt requise');
    return computeSituation(db, ctx.pid, q.period_end);
  });
  app.post('/api/p/:pid/situations/generate', async (req) => {
    const ctx = projectCtx(req); requireWrite(ctx, WRITE_GROUPS.finance);
    const b = (req.body ?? {}) as any; if (!isDate(b.period_end)) throw bad('Date d\'arrêt requise');
    const r = db.transaction(() => generateSituation(db, ctx.pid, b.period_end, ctx.user.id))();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'situation_generate', entityType: 'situations', entityId: r.id, after: { number: r.number, version: r.version, gross_period: r.gross_period } });
    return r;
  });
  app.get('/api/p/:pid/situations/:id', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const s = own(ctx, 'situations', id);
    return { ...s, deductions: JSON.parse(s.deductions || '[]'), params_snapshot: JSON.parse(s.params_snapshot || '{}'), lines: db.prepare('SELECT * FROM situation_lines WHERE situation_id=? ORDER BY id').all(id),
      payments: db.prepare('SELECT * FROM payments WHERE situation_id=?').all(id) };
  });
  app.post('/api/p/:pid/situations/:id/:action', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const s = own(ctx, 'situations', id);
    const action = (req.params as any).action;
    if (action === 'submit') { requireWrite(ctx, WRITE_GROUPS.finance); if (s.status !== 'brouillon') throw conflict('Seul un brouillon peut être soumis'); db.prepare(`UPDATE situations SET status='soumise' WHERE id=?`).run(id); }
    else if (action === 'approve') { requireAction(ctx, 'approve_situation'); db.transaction(() => approveSituation(db, ctx.pid, id, ctx.user.id))(); }
    else if (action === 'cancel') { requireWrite(ctx, WRITE_GROUPS.finance); if (s.status === 'approuvee') throw conflict('Une situation approuvée ne peut être annulée : corrigez dans la situation suivante'); db.prepare(`UPDATE situations SET status='annulee' WHERE id=?`).run(id); }
    else throw bad('Action invalide');
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `situation_${action}`, entityType: 'situations', entityId: id });
    return db.prepare('SELECT * FROM situations WHERE id=?').get(id);
  });

  // ───────── Modifications / avenants ─────────
  app.post('/api/p/:pid/changes/:id/:action', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'approve_change');
    const id = Number((req.params as any).id); const c = own(ctx, 'changes', id); const action = (req.params as any).action;
    const b = (req.body ?? {}) as any;
    if (!['en_attente', 'brouillon'].includes(c.status)) throw conflict('Modification déjà traitée');
    const warnings: string[] = [];
    if (action === 'approve') {
      if (!b.approval_reference) throw bad('Référence de l\'acte d\'approbation obligatoire (avenant signé, OS…)');
      db.transaction(() => {
        db.prepare(`UPDATE changes SET status='approuve', approved_at=datetime('now'), approved_by=?, approval_reference=?, approved_cost_impact=?, approved_delay_days=? WHERE id=?`)
          .run(ctx.user.id, b.approval_reference, b.approved_cost_impact ?? null, b.approved_delay_days ?? null, id);
        for (const p of db.prepare(`SELECT * FROM prices WHERE change_id=? AND origin='supplementaire_non_approuve'`).all(id) as any[]) {
          if (p.unit_price == null) { warnings.push(`${p.number} : prix non fixé, reste « non approuvé »`); continue; }
          db.prepare(`UPDATE prices SET origin=?, extraction_status='valide', validated_by=?, validated_at=datetime('now') WHERE id=?`).run(c.type === 'avenant' ? 'avenant' : 'supplementaire_approuve', ctx.user.id, p.id);
          db.prepare('INSERT INTO price_history(price_id,field,old_value,new_value,source,changed_by) VALUES (?,?,?,?,?,?)').run(p.id, 'origin', p.origin, c.type === 'avenant' ? 'avenant' : 'supplementaire_approuve', `${c.reference} (${b.approval_reference})`, ctx.user.id);
        }
      })();
    } else if (action === 'refuse') db.prepare(`UPDATE changes SET status='refuse' WHERE id=?`).run(id);
    else if (action === 'submit') db.prepare(`UPDATE changes SET status='en_attente', submitted_at=date('now') WHERE id=?`).run(id);
    else throw bad('Action invalide');
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `change_${action}`, entityType: 'changes', entityId: id, after: b });
    return { ...(db.prepare('SELECT * FROM changes WHERE id=?').get(id) as object), _warnings: warnings };
  });
  app.get('/api/p/:pid/changes/:id/impact', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const c = own(ctx, 'changes', id);
    const lines = db.prepare('SELECT cl.*, p.number, p.unit, p.unit_price FROM change_lines cl JOIN prices p ON p.id=cl.price_id WHERE cl.change_id=?').all(id) as any[];
    const qtyValue = lines.reduce((s, l) => s + (l.unit_price != null ? l.qty_variation * l.unit_price : 0), 0);
    const newPrices = db.prepare('SELECT number, designation, unit_price, contract_qty FROM prices WHERE change_id=?').all(id);
    const sched = c.proposed_delay_days != null ? { proposed_delay_days: c.proposed_delay_days, note: 'Impact délai proposé par l\'émetteur ; l\'impact calculé dépend des tâches ajoutées/modifiées au planning (simulez-les en scénario).' } : null;
    return { change: c, lines, quantity_value_impact: Math.round(qtyValue * 100) / 100, lines_without_price: lines.filter(l => l.unit_price == null).length, new_prices: newPrices, schedule: sched };
  });

  // ───────── Achats ─────────
  app.post('/api/p/:pid/purchase_orders/:id/status', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const po = own(ctx, 'purchase_orders', id);
    const b = (req.body ?? {}) as any;
    const flow: Record<string, string[]> = { a_valider: ['brouillon'], validee: ['a_valider'], envoyee: ['validee'], livree_partiellement: ['envoyee', 'livree_partiellement'], livree: ['envoyee', 'livree_partiellement'], annulee: ['brouillon', 'a_valider', 'validee'], brouillon: ['a_valider'] };
    if (!flow[b.status]?.includes(po.status)) throw conflict(`Passage ${po.status} → ${b.status} interdit`);
    if (b.status === 'validee') requireAction(ctx, 'approve_po'); else requireWrite(ctx, WRITE_GROUPS.achats);
    if (b.status === 'validee') {
      const lines = db.prepare('SELECT count(*) n FROM po_lines WHERE po_id=?').get(id) as any; if (!lines.n) throw conflict('Commande sans ligne');
      // Contrôle : une commande liée à un prérequis d'approvisionnement soumis à approbation ne peut être validée avant approbation
      const blocked = db.prepare(`SELECT p.title FROM po_lines pl JOIN prerequisites p ON p.task_id=pl.task_id AND p.procurement=1 AND p.needs_submission=1 AND p.order_requires_approval=1 AND p.status NOT IN ('accepte','accepte_avec_observations') WHERE pl.po_id=?`).all(id) as any[];
      if (blocked.length && !(db.prepare('SELECT order_before_approval_allowed o FROM projects WHERE id=?').get(ctx.pid) as any).o) throw conflict(`Commande bloquée : approbation préalable requise (${blocked.map(x => x.title).join(', ')})`);
    }
    db.prepare(`UPDATE purchase_orders SET status=?, approved_by=CASE WHEN ?='validee' THEN ? ELSE approved_by END, approved_at=CASE WHEN ?='validee' THEN datetime('now') ELSE approved_at END, order_date=CASE WHEN ?='envoyee' THEN coalesce(order_date,date('now')) ELSE order_date END WHERE id=?`)
      .run(b.status, b.status, ctx.user.id, b.status, b.status, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `po_${b.status}`, entityType: 'purchase_orders', entityId: id });
    return db.prepare('SELECT * FROM purchase_orders WHERE id=?').get(id);
  });

  // ───────── Scénarios ─────────
  app.post('/api/p/:pid/scenarios/:id/evaluate', async (req) => {
    const ctx = projectCtx(req); const id = Number((req.params as any).id); const s = own(ctx, 'scenarios', id);
    const mods = JSON.parse(s.modifications || '[]');
    const cmp = compareSchedules(runSchedule(db, ctx.pid), runSchedule(db, ctx.pid, mods), names(ctx.pid));
    const touchedCritical = mods.filter((m: any) => m.task_id).map((m: any) => ({ task_id: m.task_id, critical_before: cmp.critical_before.includes(m.task_id) }));
    const result = { ...cmp, touched: touchedCritical, extra_cost: s.extra_cost,
      reading: touchedCritical.length && touchedCritical.every((t: any) => !t.critical_before) && (cmp.finish_delta_calendar_days ?? 0) === 0
        ? 'Les tâches modifiées ne sont pas sur le chemin critique : aucun gain sur la date de fin.' : null,
      evaluated_at: new Date().toISOString() };
    if (can(ctx, 'apply_scenario') || WRITE_GROUPS.decision.includes(ctx.role)) db.prepare(`UPDATE scenarios SET result=?, status=CASE WHEN status='propose' THEN 'evalue' ELSE status END WHERE id=?`).run(JSON.stringify(result), id);
    return result;
  });
  app.post('/api/p/:pid/scenarios/combine', async (req) => {
    const ctx = projectCtx(req); const ids: number[] = ((req.body as any)?.ids ?? []).map(Number);
    const base = runSchedule(db, ctx.pid); const all: Modification[] = []; const individual: any[] = [];
    for (const id of ids) {
      const s = own(ctx, 'scenarios', id); const m = JSON.parse(s.modifications || '[]'); all.push(...m);
      const r = runSchedule(db, ctx.pid, m);
      individual.push({ id, name: s.name, delta: base.project_finish && r.project_finish ? toDay(r.project_finish) - toDay(base.project_finish) : null });
    }
    const comb = runSchedule(db, ctx.pid, all);
    const combined = base.project_finish && comb.project_finish ? toDay(comb.project_finish) - toDay(base.project_finish) : null;
    return { individual, sum_of_individual: individual.reduce((s, x) => s + (x.delta ?? 0), 0), combined_delta: combined, finish_before: base.project_finish, finish_combined: comb.project_finish,
      note: 'Les gains ne s\'additionnent pas nécessairement : le gain combiné est recalculé sur le réseau complet.' };
  });
  app.post('/api/p/:pid/scenarios/:id/apply', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'apply_scenario');
    const id = Number((req.params as any).id); const s = own(ctx, 'scenarios', id);
    if (s.status === 'applique') throw conflict('Scénario déjà appliqué');
    const reason = String((req.body as any)?.reason ?? '');
    if (reason.length < 5) throw bad('Motif / décision obligatoire');
    const mods = JSON.parse(s.modifications || '[]');
    const base = runSchedule(db, ctx.pid); const alt = runSchedule(db, ctx.pid, mods);
    if (alt.errors.some(e => e.type === 'cycle')) throw conflict('Scénario invalide : cycle');
    const impact = compareSchedules(base, alt, names(ctx.pid));
    db.transaction(() => {
      applyModifications(ctx, mods);
      persistCurrentSchedule(db, ctx.pid, runSchedule(db, ctx.pid));
      db.prepare('INSERT INTO schedule_revisions(project_id,reason,changes,impact,created_by) VALUES (?,?,?,?,?)').run(ctx.pid, `Scénario « ${s.name} » : ${reason}`, JSON.stringify(mods), JSON.stringify(impact), ctx.user.id);
      db.prepare(`UPDATE scenarios SET status='applique', applied_by=?, applied_at=datetime('now'), result=? WHERE id=?`).run(ctx.user.id, JSON.stringify(impact), id);
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'scenario_apply', entityType: 'scenarios', entityId: id, reason });
    return { ...impact, note: 'Appliqué au planning courant uniquement ; la référence approuvée est inchangée.' };
  });
}
