import type { FastifyInstance } from 'fastify';
import { createSession, hashPassword, projectCtx, requireAction, verifyPassword, type User } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { bad, conflict, forbidden, HttpError, notFound } from '../lib/errors.js';
import { safeName, storeFile, validateUpload, readStored } from '../lib/files.js';
import { ROLES, type Role } from '../../../shared/resources.js';
import { createBatch, getBatch, gridPreview, updateRow, validateBatch } from '../services/imports.js';

export default async function coreRoutes(app: FastifyInstance) {
  const db = (app as any).db;
  const storageDir: string = (app as any).storageDir;

  app.post('/api/auth/login', async (req, reply) => {
    const { email, password } = (req.body ?? {}) as any;
    const u = db.prepare('SELECT * FROM users WHERE email=? AND active=1').get(String(email ?? '').toLowerCase().trim()) as any;
    if (!u || !verifyPassword(String(password ?? ''), u.password_hash)) { audit(db, { action: 'login_failed', after: { email } }); throw new HttpError(401, 'Identifiants incorrects'); }
    const token = createSession(db, u.id);
    reply.setCookie('sid', token, { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.COOKIE_SECURE === '1', maxAge: 12 * 3600 });
    audit(db, { userId: u.id, action: 'login' });
    return { id: u.id, email: u.email, name: u.name, is_superadmin: u.is_superadmin };
  });
  app.post('/api/auth/logout', async (req, reply) => {
    const t = req.cookies?.sid; if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
    reply.clearCookie('sid', { path: '/' }); return { ok: true };
  });
  app.get('/api/auth/me', async (req) => {
    const u = (req as any).user as User | null; if (!u) throw new HttpError(401, 'Non connecté');
    return u;
  });
  app.post('/api/auth/password', async (req) => {
    const u = (req as any).user as User | null; if (!u) throw new HttpError(401, 'Non connecté');
    const { current, next } = (req.body ?? {}) as any;
    const row = db.prepare('SELECT password_hash FROM users WHERE id=?').get(u.id) as any;
    if (!verifyPassword(String(current ?? ''), row.password_hash)) throw bad('Mot de passe actuel incorrect');
    if (String(next ?? '').length < 10) throw bad('Le nouveau mot de passe doit faire au moins 10 caractères');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(next), u.id);
    audit(db, { userId: u.id, action: 'password_change' });
    return { ok: true };
  });

  app.get('/api/projects', async (req) => {
    const u = (req as any).user as User | null; if (!u) throw new HttpError(401, 'Non connecté');
    if (u.is_superadmin) return db.prepare(`SELECT p.*, coalesce(m.role,'admin_projet') role FROM projects p LEFT JOIN project_members m ON m.project_id=p.id AND m.user_id=? ORDER BY p.is_demo, p.name`).all(u.id);
    return db.prepare('SELECT p.*, m.role FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=? ORDER BY p.is_demo, p.name').all(u.id);
  });
  app.post('/api/projects', async (req) => {
    const u = (req as any).user as User | null; if (!u) throw new HttpError(401, 'Non connecté');
    if (!u.is_superadmin) throw forbidden('Création de projet réservée à l\'administrateur de la plateforme');
    const b = (req.body ?? {}) as any;
    if (!b.code || !b.name) throw bad('Code et nom obligatoires');
    return db.transaction(() => {
      const info = db.prepare('INSERT INTO projects(code,name,nature,location,client,currency,is_demo) VALUES (?,?,?,?,?,?,0)').run(String(b.code), String(b.name), b.nature ?? null, b.location ?? null, b.client ?? null, b.currency || 'MAD');
      const pid = Number(info.lastInsertRowid);
      db.prepare('INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,?)').run(pid, u.id, 'admin_projet');
      const cal = db.prepare(`INSERT INTO calendars(project_id,name,workdays,status,notes) VALUES (?,?,?,?,?)`).run(pid, 'Calendrier chantier', '1111110', 'a_confirmer', 'Hypothèse : lundi à samedi travaillés. Jours fériés à saisir. À confirmer.');
      db.prepare('UPDATE projects SET default_calendar_id=? WHERE id=?').run(cal.lastInsertRowid, pid);
      const iss = db.prepare('INSERT INTO issues(project_id,kind,title,detail,created_by) VALUES (?,?,?,?,?)');
      iss.run(pid, 'hypothese', 'Calendrier lundi–samedi', 'Calendrier par défaut à confirmer (jours travaillés, heures, jours fériés, période de Ramadan).', u.id);
      iss.run(pid, 'donnee_manquante', 'Date de démarrage (OS) et délai contractuel', 'Nécessaires au calcul du planning et des dates au plus tard.', u.id);
      iss.run(pid, 'donnee_manquante', 'Régime HT/TTC des prix', 'À confirmer d\'après le bordereau / CPS.', u.id);
      audit(db, { projectId: pid, userId: u.id, action: 'project_create', entityType: 'projects', entityId: pid, after: b });
      return db.prepare('SELECT * FROM projects WHERE id=?').get(pid);
    })();
  });
  app.get('/api/p/:pid', async (req) => { const ctx = projectCtx(req); return { ...db.prepare('SELECT * FROM projects WHERE id=?').get(ctx.pid), role: ctx.role }; });
  const PROJECT_FIELDS = ['name', 'nature', 'location', 'client', 'contract_reference', 'currency', 'price_tax_regime', 'start_date', 'contract_duration_days', 'contract_duration_basis', 'contract_end_date', 'default_calendar_id', 'prep_day_basis', 'order_before_approval_allowed', 'status', 'notes'];
  app.patch('/api/p/:pid', async (req) => {
    const ctx = projectCtx(req);
    if (!['admin_projet', 'conducteur'].includes(ctx.role)) throw forbidden();
    const b = (req.body ?? {}) as any;
    const upd = Object.fromEntries(Object.entries(b).filter(([k]) => PROJECT_FIELDS.includes(k)).map(([k, v]) => [k, v === '' ? null : v]));
    if (upd.price_tax_regime && !['HT', 'TTC'].includes(upd.price_tax_regime as string)) throw bad('Régime HT ou TTC');
    if (upd.contract_duration_basis && !['calendaires', 'ouvres'].includes(upd.contract_duration_basis as string)) throw bad('Base du délai invalide');
    if (upd.default_calendar_id) { const c = db.prepare('SELECT project_id FROM calendars WHERE id=?').get(upd.default_calendar_id) as any; if (c?.project_id !== ctx.pid) throw bad('Calendrier invalide'); }
    const old = db.prepare('SELECT * FROM projects WHERE id=?').get(ctx.pid);
    if (Object.keys(upd).length) db.prepare(`UPDATE projects SET ${Object.keys(upd).map(k => `${k}=?`).join(',')} WHERE id=?`).run(...Object.values(upd) as any[], ctx.pid);
    const row = db.prepare('SELECT * FROM projects WHERE id=?').get(ctx.pid);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'project_update', entityType: 'projects', entityId: ctx.pid, before: old, after: row });
    return row;
  });

  // Membres et rôles
  app.get('/api/p/:pid/members', async (req) => {
    const ctx = projectCtx(req);
    return db.prepare('SELECT u.id, u.email, u.name, m.role FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? ORDER BY u.name').all(ctx.pid);
  });
  app.post('/api/p/:pid/members', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'manage_members');
    const { email, name, role, password } = (req.body ?? {}) as any;
    if (!(role in ROLES)) throw bad('Rôle invalide');
    const em = String(email ?? '').toLowerCase().trim(); if (!/^[^@\s]+@[^@\s]+$/.test(em)) throw bad('Courriel invalide');
    let u = db.prepare('SELECT id FROM users WHERE email=?').get(em) as any;
    if (!u) {
      if (!password || String(password).length < 10) throw bad('Nouvel utilisateur : mot de passe initial d\'au moins 10 caractères');
      u = { id: Number(db.prepare('INSERT INTO users(email,name,password_hash) VALUES (?,?,?)').run(em, name || em, hashPassword(password)).lastInsertRowid) };
    }
    db.prepare('INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role').run(ctx.pid, u.id, role as Role);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'member_set', entityType: 'users', entityId: u.id, after: { role } });
    return { ok: true };
  });
  app.delete('/api/p/:pid/members/:uid', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'manage_members');
    const uid = Number((req.params as any).uid);
    if (uid === ctx.user.id) throw conflict('Vous ne pouvez pas vous retirer vous-même');
    db.prepare('DELETE FROM project_members WHERE project_id=? AND user_id=?').run(ctx.pid, uid);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'member_remove', entityType: 'users', entityId: uid });
    return { ok: true };
  });

  app.get('/api/p/:pid/audit', async (req) => {
    const ctx = projectCtx(req);
    const q = req.query as any;
    return db.prepare(`SELECT a.*, u.name user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.project_id=? ${q.entity_type ? 'AND a.entity_type=?' : ''} ${q.entity_id ? 'AND a.entity_id=?' : ''} ORDER BY a.id DESC LIMIT 500`)
      .all(ctx.pid, ...(q.entity_type ? [q.entity_type] : []), ...(q.entity_id ? [Number(q.entity_id)] : []));
  });
  app.get('/api/p/:pid/prices/:id/history', async (req) => {
    const ctx = projectCtx(req);
    const id = Number((req.params as any).id);
    const p = db.prepare('SELECT project_id FROM prices WHERE id=?').get(id) as any; if (p?.project_id !== ctx.pid) throw notFound();
    return db.prepare('SELECT h.*, u.name user_name FROM price_history h LEFT JOIN users u ON u.id=h.changed_by WHERE price_id=? ORDER BY h.id DESC').all(id);
  });

  // Fichiers
  app.post('/api/p/:pid/files', async (req) => {
    const ctx = projectCtx(req);
    if (ctx.role === 'lecteur') throw forbidden();
    const parts = req.parts(); const fields: Record<string, string> = {}; let file: { name: string; buf: Buffer } | null = null;
    for await (const part of parts) {
      if (part.type === 'file') { if (file) throw bad('Un seul fichier par envoi'); file = { name: part.filename, buf: await part.toBuffer() }; }
      else fields[part.fieldname] = String(part.value);
    }
    if (!file) throw bad('Aucun fichier');
    const { mime } = validateUpload(file.name, file.buf);
    const { sha, stored } = storeFile(storageDir, ctx.pid, file.buf);
    const info = db.prepare('INSERT INTO files(project_id,entity_type,entity_id,file_name,stored_name,mime,size,sha256,taken_at,caption,uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(ctx.pid, fields.entity_type || null, fields.entity_id ? Number(fields.entity_id) : null, safeName(file.name), stored, mime, file.buf.length, sha, fields.taken_at || null, fields.caption || null, ctx.user.id);
    const fid = Number(info.lastInsertRowid);
    if (fields.document_id) {
      const d = db.prepare('SELECT project_id FROM documents WHERE id=?').get(Number(fields.document_id)) as any;
      if (d?.project_id !== ctx.pid) throw bad('Document invalide');
      const label = fields.version_label || `${(db.prepare('SELECT count(*) n FROM document_versions WHERE document_id=?').get(Number(fields.document_id)) as any).n + 1}`;
      if (db.prepare('SELECT 1 FROM document_versions WHERE document_id=? AND version_label=?').get(Number(fields.document_id), label)) throw conflict(`La version « ${label} » existe déjà : une nouvelle version ne remplace jamais l'ancienne`);
      db.prepare(`UPDATE document_versions SET status='remplacee' WHERE document_id=? AND status='courante'`).run(Number(fields.document_id));
      db.prepare('INSERT INTO document_versions(document_id,version_label,index_label,file_id,issued_at,status,uploaded_by,notes) VALUES (?,?,?,?,?,?,?,?)')
        .run(Number(fields.document_id), label, fields.index_label || null, fid, fields.issued_at || null, 'courante', ctx.user.id, fields.notes || null);
    }
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'file_upload', entityType: 'files', entityId: fid, after: { name: file.name, sha, entity_type: fields.entity_type, entity_id: fields.entity_id } });
    return db.prepare('SELECT * FROM files WHERE id=?').get(fid);
  });
  app.get('/api/p/:pid/files', async (req) => {
    const ctx = projectCtx(req); const q = req.query as any;
    return db.prepare(`SELECT f.*, u.name uploader FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.project_id=? ${q.entity_type ? 'AND f.entity_type=?' : ''} ${q.entity_id ? 'AND f.entity_id=?' : ''} ORDER BY f.id DESC`)
      .all(ctx.pid, ...(q.entity_type ? [q.entity_type] : []), ...(q.entity_id ? [Number(q.entity_id)] : []));
  });
  app.get('/api/p/:pid/files/:id/download', async (req, reply) => {
    const ctx = projectCtx(req);
    const f = db.prepare('SELECT * FROM files WHERE id=? AND project_id=?').get(Number((req.params as any).id), ctx.pid) as any;
    if (!f) throw notFound();
    const buf = readStored(storageDir, ctx.pid, f.stored_name);
    const inline = (req.query as any).inline === '1' && f.mime.startsWith('image/');
    reply.header('Content-Type', f.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox")
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.file_name)}`);
    return reply.send(buf);
  });

  // Import contrôlé
  app.get('/api/p/:pid/imports', async (req) => {
    const ctx = projectCtx(req);
    return db.prepare(`SELECT b.*, d.title doc_title, v.version_label FROM import_batches b LEFT JOIN document_versions v ON v.id=b.doc_version_id LEFT JOIN documents d ON d.id=v.document_id WHERE b.project_id=? ORDER BY b.id DESC`).all(ctx.pid)
      .map((b: any) => ({ ...b, stats: JSON.parse(b.stats || '{}') }));
  });
  app.get('/api/p/:pid/imports/grid/:vid', async (req) => { const ctx = projectCtx(req); return gridPreview(ctx, storageDir, Number((req.params as any).vid)); });
  app.post('/api/p/:pid/imports', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_import');
    const b = (req.body ?? {}) as any;
    if (!['prix', 'quantites', 'clauses'].includes(b.target)) throw bad('Cible d\'import invalide');
    return createBatch(ctx, storageDir, Number(b.document_version_id), b.target, b.map ? { sheet: b.sheet, headerRow: b.header_row != null ? Number(b.header_row) : undefined, map: b.map } : undefined);
  });
  app.get('/api/p/:pid/imports/:id', async (req) => { const ctx = projectCtx(req); return getBatch(db, ctx.pid, Number((req.params as any).id)); });
  app.patch('/api/p/:pid/imports/:id/rows/:rid', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_import');
    return updateRow(ctx, Number((req.params as any).id), Number((req.params as any).rid), (req.body ?? {}) as any);
  });
  app.post('/api/p/:pid/imports/:id/bulk', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_import');
    const { row_ids, decision } = (req.body ?? {}) as any;
    if (!Array.isArray(row_ids)) throw bad('row_ids attendu');
    for (const rid of row_ids) updateRow(ctx, Number((req.params as any).id), Number(rid), { decision });
    return getBatch(db, ctx.pid, Number((req.params as any).id));
  });
  app.post('/api/p/:pid/imports/:id/validate', async (req) => { const ctx = projectCtx(req); requireAction(ctx, 'validate_import'); return validateBatch(ctx, Number((req.params as any).id)); });
  app.post('/api/p/:pid/imports/:id/reject', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_import');
    db.prepare(`UPDATE import_batches SET status='rejete' WHERE id=? AND project_id=? AND status='previsualisation'`).run(Number((req.params as any).id), ctx.pid);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'import_reject', entityType: 'import_batches', entityId: Number((req.params as any).id) });
    return { ok: true };
  });

  // Validation unitaire de prix et clauses
  app.post('/api/p/:pid/prices/:id/validate', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_price');
    const id = Number((req.params as any).id);
    const p = db.prepare('SELECT * FROM prices WHERE id=? AND project_id=?').get(id, ctx.pid) as any; if (!p) throw notFound();
    if (!p.number || !p.designation) throw bad('Numéro et désignation obligatoires');
    db.prepare(`UPDATE prices SET extraction_status='valide', validated_by=?, validated_at=datetime('now') WHERE id=?`).run(ctx.user.id, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'price_validate', entityType: 'prices', entityId: id });
    return db.prepare('SELECT * FROM prices WHERE id=?').get(id);
  });
  app.post('/api/p/:pid/prices/supplementary', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_price');
    const b = (req.body ?? {}) as any;
    if (!b.number || !b.designation) throw bad('Numéro provisoire et désignation obligatoires');
    const info = db.prepare(`INSERT INTO prices(project_id,lot_id,number,designation,unit,price_kind,unit_price,origin,change_id,extraction_status,currency) VALUES (?,?,?,?,?,?,?,'supplementaire_non_approuve',?,'saisie_manuelle',(SELECT currency FROM projects WHERE id=?))`)
      .run(ctx.pid, b.lot_id ?? null, String(b.number), b.designation, b.unit ?? null, b.price_kind ?? 'unitaire', b.unit_price ?? null, b.change_id ?? null, ctx.pid);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'price_supplementary_create', entityType: 'prices', entityId: Number(info.lastInsertRowid), after: b });
    return db.prepare('SELECT * FROM prices WHERE id=?').get(info.lastInsertRowid);
  });
  app.post('/api/p/:pid/clauses/:id/validate', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_params');
    const id = Number((req.params as any).id);
    const c = db.prepare('SELECT * FROM clauses WHERE id=? AND project_id=?').get(id, ctx.pid) as any; if (!c) throw notFound();
    const b = (req.body ?? {}) as any;
    const status = b.reject ? 'rejete' : 'valide';
    db.transaction(() => {
      db.prepare(`UPDATE clauses SET status=?, validated_by=?, validated_at=datetime('now'), param_key=coalesce(?,param_key), param_value=coalesce(?,param_value) WHERE id=?`).run(status, ctx.user.id, b.param_key ?? null, b.param_value ?? null, id);
      const key = b.param_key ?? c.param_key; const val = b.param_value ?? c.param_value;
      if (status === 'valide' && b.apply_param && key) {
        const n = Number(String(val).replace(',', '.'));
        if (!Number.isFinite(n)) throw bad('Valeur du paramètre non numérique');
        db.prepare(`INSERT INTO finance_params(project_id,key,value,clause_id,source_reference,status,validated_by,validated_at) VALUES (?,?,?,?,?,'valide',?,datetime('now'))
          ON CONFLICT(project_id,key) DO UPDATE SET value=excluded.value, clause_id=excluded.clause_id, source_reference=excluded.source_reference, status='valide', validated_by=excluded.validated_by, validated_at=excluded.validated_at`)
          .run(ctx.pid, key, n, id, `Art. ${c.article ?? '?'} — ${c.source_location ?? ''}`, ctx.user.id);
      }
    })();
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: `clause_${status}`, entityType: 'clauses', entityId: id, after: b });
    return db.prepare('SELECT * FROM clauses WHERE id=?').get(id);
  });
  app.post('/api/p/:pid/finance_params/:id/validate', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_params');
    const id = Number((req.params as any).id);
    const fp = db.prepare('SELECT * FROM finance_params WHERE id=? AND project_id=?').get(id, ctx.pid) as any; if (!fp) throw notFound();
    if (!fp.clause_id && !fp.source_reference) throw bad('Un paramètre financier ne peut être validé sans référence à la pièce du marché');
    db.prepare(`UPDATE finance_params SET status='valide', validated_by=?, validated_at=datetime('now') WHERE id=?`).run(ctx.user.id, id);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'finance_param_validate', entityType: 'finance_params', entityId: id, after: fp });
    return { ok: true };
  });
  app.post('/api/p/:pid/document_hierarchy/validate', async (req) => {
    const ctx = projectCtx(req); requireAction(ctx, 'validate_price');
    db.prepare(`UPDATE document_hierarchy SET validated_by=?, validated_at=datetime('now') WHERE project_id=?`).run(ctx.user.id, ctx.pid);
    audit(db, { projectId: ctx.pid, userId: ctx.user.id, action: 'hierarchy_validate', entityType: 'document_hierarchy' });
    return { ok: true };
  });
}
