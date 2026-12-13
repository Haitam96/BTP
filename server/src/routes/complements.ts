import type { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';
import { projectCtx, requireAction, hashPassword, type Ctx, type User } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { bad, conflict, forbidden, HttpError, notFound } from '../lib/errors.js';
import { round2 } from '../domain/numbers.js';
import { validatedParams, contractAmounts } from '../services/finance.js';
import { checkFormula, coefficientK, proposePenalty, remainingAfterRegularizations } from '../services/complements.js';

const today = () => new Date().toISOString().slice(0, 10);
const isDate = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
function own(ctx: Ctx, table: string, id: number) {
  const r = ctx.db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id) as any;
  if (!r || r.project_id !== ctx.pid) throw notFound();
  return r;
}

export default async function complementRoutes(app: FastifyInstance) {
  const db = (app as any).db;

  // ───────── Régularisation d'une quantité déjà attachée ─────────
  app.post('/api/p/:pid/quantities/:id/regularize', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'accept_quantity');
    const id = Number((req.params as any).id); const q = own(ctx, 'quantity_entries', id);
    const b = (req.body ?? {}) as any;
    if (!q.attachment_id) throw conflict('Saisie non attachée : corrigez-la directement (refus ou correction tracée).');
    const a = db.prepare('SELECT * FROM attachments WHERE id=?').get(q.attachment_id) as any;
    if (a.status !== 'contradictoire_valide') throw conflict(`Attachement ${a.number} non validé : retirez la saisie de l'attachement puis corrigez-la.`);
    if (!b.reason || String(b.reason).trim().length < 5) throw bad('Motif de la régularisation obligatoire');
    const delta = Number(b.delta);
    if (!Number.isFinite(delta) || delta === 0) throw bad('Écart non nul attendu : négatif pour déduire, positif pour compléter');
    const rest = remainingAfterRegularizations(db, id);
    if (rest + delta < -1e-9) throw bad(`Régularisation refusée : elle déduirait plus que la quantité de la saisie (reste ${rest}).`);
    const date = isDate(b.date) ? b.date : today();
    if (date < a.period_end) throw bad(`La régularisation doit être datée après l'attachement ${a.number} (arrêté au ${a.period_end}).`);
    const newId = Number(db.prepare(`INSERT INTO quantity_entries(project_id,date,price_id,task_id,location_id,quantity,unit,is_rework,status,measurement_detail,declared_by,notes,corrects_entry_id) VALUES (?,?,?,?,?,?,?,0,'declaree',?,?,?,?)`)
      .run(ctx.pid, date, q.price_id, q.task_id, q.location_id, delta, q.unit, b.measurement_detail ?? null, ctx.user.id, `Régularisation de la saisie #${id} (attachement ${a.number}) : ${b.reason}`, id).lastInsertRowid);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'quantity_regularize', entityType: 'quantity_entries', entityId: id, after: { new_id: newId, delta, date }, reason: b.reason });
    return { new_id: newId, remaining_after: round2(rest + delta), note: 'Régularisation déclarée : elle suit le contrôle et l\'acceptation, puis entre dans l\'attachement suivant.' };
  });

  // ───────── Pénalités ─────────
  app.post('/api/p/:pid/penalties/:id/compute', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'decide_penalty');
    const p = own(ctx, 'penalties', Number((req.params as any).id));
    if (p.status !== 'constatee') throw conflict('Calcul possible seulement sur une pénalité constatée');
    const r = proposePenalty(db, ctx.pid, p.id, Number(p.days_late), validatedParams(db, ctx.pid), contractAmounts(db, ctx.pid).revised_total);
    db.prepare('UPDATE penalties SET computed_amount=?, calc_detail=? WHERE id=?').run(r.amount, r.detail, p.id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'penalty_compute', entityType: 'penalties', entityId: p.id, after: r });
    return db.prepare('SELECT * FROM penalties WHERE id=?').get(p.id);
  });
  app.post('/api/p/:pid/penalties/:id/decide', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'decide_penalty');
    const p = own(ctx, 'penalties', Number((req.params as any).id)); const b = (req.body ?? {}) as any;
    if (p.status !== 'constatee') throw conflict('Pénalité déjà décidée ou annulée');
    if (!String(b.decision_reference ?? '').trim()) throw bad('Référence de la décision obligatoire (courrier, ordre de service, décompte notifié…)');
    if (!isDate(b.decision_date)) throw bad('Date de la décision obligatoire');
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw bad('Montant décidé positif attendu');
    const warnings: string[] = [];
    if (p.computed_amount != null && Math.abs(p.computed_amount - amount) > 0.01) warnings.push(`Montant décidé (${amount}) différent du calcul proposé (${p.computed_amount}) : la décision fait foi, l'écart est tracé.`);
    db.prepare(`UPDATE penalties SET status='decidee', amount=?, decision_reference=?, decision_date=?, decided_by=?, decided_at=datetime('now') WHERE id=?`).run(round2(amount), String(b.decision_reference).trim(), b.decision_date, ctx.user.id, p.id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'penalty_decide', entityType: 'penalties', entityId: p.id, before: p, after: b, reason: warnings.join(' ') || undefined });
    return { ...(db.prepare('SELECT * FROM penalties WHERE id=?').get(p.id) as object), _warnings: warnings };
  });
  app.post('/api/p/:pid/penalties/:id/cancel', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'decide_penalty');
    const p = own(ctx, 'penalties', Number((req.params as any).id)); const b = (req.body ?? {}) as any;
    if (p.situation_id) throw conflict('Pénalité déjà déduite dans une situation approuvée : une remise se traite dans une situation suivante, par décision.');
    if (p.status === 'annulee') throw conflict('Déjà annulée');
    if (!b.reason || String(b.reason).trim().length < 5) throw bad('Motif d\'annulation obligatoire');
    db.prepare(`UPDATE penalties SET status='annulee', notes=trim(coalesce(notes,'') || char(10) || ?) WHERE id=?`).run(`Annulée : ${b.reason}`, p.id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'penalty_cancel', entityType: 'penalties', entityId: p.id, reason: b.reason });
    return db.prepare('SELECT * FROM penalties WHERE id=?').get(p.id);
  });

  // ───────── Révision des prix ─────────
  app.post('/api/p/:pid/revision_formulas/:id/validate', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_params');
    const f = own(ctx, 'revision_formulas', Number((req.params as any).id));
    if (!f.clause_id && !String(f.source_reference ?? '').trim()) throw bad('Une formule de révision ne peut être validée sans référence à la pièce du marché');
    const { errors } = checkFormula(f); if (errors.length) throw bad(errors.join(' ; '));
    const other = db.prepare(`SELECT label FROM revision_formulas WHERE project_id=? AND status='valide' AND id<>? AND lot_id IS ?`).get(ctx.pid, f.id, f.lot_id ?? null) as any;
    if (other) throw conflict(`Une formule validée existe déjà pour ${f.lot_id ? 'ce lot' : 'l\'ensemble des prix'} (« ${other.label} ») : une seule formule par lot.`);
    db.prepare(`UPDATE revision_formulas SET status='valide', validated_by=?, validated_at=datetime('now') WHERE id=?`).run(ctx.user.id, f.id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'revision_formula_validate', entityType: 'revision_formulas', entityId: f.id, after: f });
    return db.prepare('SELECT * FROM revision_formulas WHERE id=?').get(f.id);
  });
  app.get('/api/p/:pid/revision_formulas/:id/k', async (req) => {
    const ctx = projectCtx(req);
    const f = own(ctx, 'revision_formulas', Number((req.params as any).id)); const month = String((req.query as any).month ?? '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('Mois au format AAAA-MM');
    return { formula: f.label, month, ...coefficientK(db, ctx.pid, f, month), status: f.status };
  });

  // ───────── Filtres enregistrés (personnels ou partagés) ─────────
  app.get('/api/p/:pid/saved_filters', async (req) => {
    const ctx = projectCtx(req); const view = String((req.query as any).view ?? '');
    return db.prepare(`SELECT f.*, u.name owner FROM saved_filters f JOIN users u ON u.id=f.user_id WHERE f.project_id=? AND f.view=? AND (f.user_id=? OR f.shared=1) ORDER BY f.shared, f.name`).all(ctx.pid, view, ctx.user.id)
      .map((f: any) => ({ ...f, config: JSON.parse(f.config), mine: f.user_id === ctx.user.id }));
  });
  app.post('/api/p/:pid/saved_filters', async (req) => {
    const ctx = projectCtx(req); const b = (req.body ?? {}) as any;
    const name = String(b.name ?? '').trim(); const view = String(b.view ?? '').trim();
    if (!name || !view) throw bad('Nom et vue obligatoires');
    if (b.shared && ctx.role === 'lecteur') throw forbidden('Un lecteur ne peut pas partager de filtre');
    const config = JSON.stringify(b.config ?? {}); if (config.length > 20000) throw bad('Filtre trop volumineux');
    const ex = db.prepare('SELECT id FROM saved_filters WHERE project_id=? AND user_id=? AND view=? AND name=?').get(ctx.pid, ctx.user.id, view, name) as any;
    if (ex) db.prepare('UPDATE saved_filters SET config=?, shared=? WHERE id=?').run(config, b.shared ? 1 : 0, ex.id);
    else db.prepare(`INSERT INTO saved_filters(user_id,project_id,view,name,config,shared,created_at) VALUES (?,?,?,?,?,?,datetime('now'))`).run(ctx.user.id, ctx.pid, view, name, config, b.shared ? 1 : 0);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'saved_filter_set', entityType: 'saved_filters', after: { view, name, shared: !!b.shared } });
    return { ok: true };
  });
  app.delete('/api/p/:pid/saved_filters/:id', async (req) => {
    const ctx = projectCtx(req);
    const f = db.prepare('SELECT * FROM saved_filters WHERE id=? AND project_id=?').get(Number((req.params as any).id), ctx.pid) as any;
    if (!f) throw notFound();
    if (f.user_id !== ctx.user.id && ctx.role !== 'admin_projet') throw forbidden('Seul son auteur (ou l\'administrateur du projet) peut supprimer ce filtre');
    db.prepare('DELETE FROM saved_filters WHERE id=?').run(f.id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'saved_filter_delete', entityType: 'saved_filters', entityId: f.id });
    return { ok: true };
  });

  // ───────── Administration des comptes (administrateur de la plateforme) ─────────
  const superadmin = (req: any): User => {
    const u = req.user as User | null; if (!u) throw new HttpError(401, 'Non connecté');
    if (!u.is_superadmin) throw forbidden('Réservé à l\'administrateur de la plateforme'); return u;
  };
  app.get('/api/admin/users', async (req) => {
    superadmin(req);
    return db.prepare(`SELECT u.id, u.email, u.name, u.is_superadmin, u.active, u.created_at,
      (SELECT group_concat(p.code || ' : ' || m.role, ', ') FROM project_members m JOIN projects p ON p.id=m.project_id WHERE m.user_id=u.id) projects,
      (SELECT max(at) FROM audit_log a WHERE a.user_id=u.id AND a.action='login') last_login
      FROM users u ORDER BY u.active DESC, u.name`).all();
  });
  app.post('/api/admin/users/:id', async (req) => {
    const me = superadmin(req); const id = Number((req.params as any).id); const b = (req.body ?? {}) as any;
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id) as any; if (!u) throw notFound();
    const out: any = { ok: true };
    if (b.active !== undefined) {
      if (id === me.id && !b.active) throw conflict('Vous ne pouvez pas désactiver votre propre compte');
      db.prepare('UPDATE users SET active=? WHERE id=?').run(b.active ? 1 : 0, id);
      if (!b.active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
      audit(db, { userId: me.id, action: b.active ? 'user_activate' : 'user_deactivate', entityType: 'users', entityId: id });
    }
    if (b.name !== undefined && String(b.name).trim()) { db.prepare('UPDATE users SET name=? WHERE id=?').run(String(b.name).trim(), id); audit(db, { userId: me.id, action: 'user_rename', entityType: 'users', entityId: id, after: { name: b.name } }); }
    if (b.reset_password) {
      const pw = crypto.randomBytes(9).toString('base64url');
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
      audit(db, { userId: me.id, action: 'user_password_reset', entityType: 'users', entityId: id });
      out.temporary_password = pw;
    }
    return out;
  });
}
