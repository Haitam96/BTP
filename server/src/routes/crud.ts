import type { FastifyInstance } from 'fastify';
import { RESOURCE_MAP, type Field, type Resource } from '../../../shared/resources.js';
import { projectCtx, requireWrite, can, type Ctx } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { bad, conflict, forbidden, notFound } from '../lib/errors.js';
import { normalizeUnit, unitsCompatible } from '../domain/units.js';
import { findCycle } from '../domain/schedule.js';
import { checkFormula, remainingAfterRegularizations } from '../services/complements.js';

const LABEL_SQL: Record<string, string> = {
  prices: "t.number || ' — ' || substr(t.designation,1,70)",
  tasks: "coalesce(t.wbs || ' ','') || t.name",
  locations: "t.code || ' — ' || t.name",
  lots: "t.code || ' — ' || t.name",
  document_versions: "(SELECT d.title FROM documents d WHERE d.id=t.document_id) || ' — v' || t.version_label",
  po_lines: "(SELECT o.number FROM purchase_orders o WHERE o.id=t.po_id) || ' / ' || (SELECT m.name FROM materials m WHERE m.id=t.material_id)",
  attendance: "coalesce((SELECT w.name FROM workers w WHERE w.id=t.worker_id), t.trade, 'Ligne') || ' (' || (SELECT r.date FROM daily_reports r WHERE r.id=t.report_id) || ')'",
  situations: "'Situation n°' || t.number || ' v' || t.version",
  prerequisites: "t.title",
  quantity_entries: "t.date || ' / ' || t.quantity",
};

// Écritures interdites par le CRUD générique : elles passent par des workflows dédiés.
const NO_GENERIC_CREATE = new Set(['situations', 'baselines']);
const NO_GENERIC_UPDATE = new Set(['situations']);
const REPORT_CHILDREN = new Set(['attendance', 'report_equipment', 'report_events']);

function coerce(field: Field, v: unknown): unknown {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null; // vide = non renseigné, jamais zéro
  switch (field.type) {
    case 'int': case 'ref': {
      const n = Number(v);
      if (!Number.isInteger(n)) throw bad(`« ${field.label} » doit être un entier`);
      return n;
    }
    case 'num': case 'money': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(n)) throw bad(`« ${field.label} » doit être un nombre`);
      return n;
    }
    case 'bool': return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
    case 'date': {
      const s = String(v);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw bad(`« ${field.label} » doit être une date AAAA-MM-JJ`);
      return s;
    }
    case 'select': {
      const s = String(v);
      if (field.options && !(s in field.options)) throw bad(`Valeur non autorisée pour « ${field.label} » : ${s}`);
      return s;
    }
    default: return String(v);
  }
}

export function rowProject(ctx: Ctx, res: Resource, id: number): number | null {
  const r = ctx.db.prepare(`SELECT ${res.projectExpr} AS pid FROM ${res.table} t WHERE t.id = ?`).get(id) as { pid: number } | undefined;
  return r ? r.pid : null;
}

function checkRefs(ctx: Ctx, res: Resource, data: Record<string, unknown>) {
  for (const fd of res.fields) {
    if (fd.type !== 'ref' || data[fd.name] == null) continue;
    const target = RESOURCE_MAP[fd.ref!];
    const pid = rowProject(ctx, target, data[fd.name] as number);
    if (pid !== ctx.pid) throw bad(`« ${fd.label} » : référence inexistante ou d'un autre projet`);
  }
}

function sanitize(res: Resource, body: Record<string, unknown>, creating: boolean) {
  const out: Record<string, unknown> = {};
  for (const fd of res.fields) {
    if (fd.readonly) continue;
    if (!(fd.name in body)) continue;
    out[fd.name] = coerce(fd, body[fd.name]);
  }
  if (creating) for (const fd of res.fields) {
    if (fd.required && (out[fd.name] === undefined || out[fd.name] === null)) throw bad(`Champ obligatoire : « ${fd.label} »`);
  }
  else for (const fd of res.fields) {
    if (fd.required && fd.name in out && out[fd.name] === null) throw bad(`Champ obligatoire : « ${fd.label} »`);
  }
  return out;
}

/** Règles métier appliquées à chaque écriture générique. Renvoie d'éventuels avertissements. */
function businessRules(ctx: Ctx, res: Resource, data: Record<string, unknown>, old: any | null): string[] {
  const db = ctx.db; const warnings: string[] = [];
  const merged = { ...(old ?? {}), ...data } as any;

  if (REPORT_CHILDREN.has(res.key) || res.key === 'hour_allocations' || (res.key === 'quantity_entries' && merged.report_id)) {
    const reportId = res.key === 'hour_allocations'
      ? (db.prepare('SELECT report_id FROM attendance WHERE id=?').get(merged.attendance_id) as any)?.report_id
      : merged.report_id;
    const rep = db.prepare('SELECT status FROM daily_reports WHERE id=?').get(reportId) as any;
    if (rep?.status === 'valide') throw conflict('Journal validé : modification impossible. Rouvrez le journal (rôle conducteur) en motivant la modification.');
  }
  if (res.key === 'daily_reports' && old?.status === 'valide') throw conflict('Journal validé : utilisez la réouverture motivée.');

  if (res.key === 'quantity_entries') {
    if (old && (old.status === 'acceptee' || old.attachment_id)) throw conflict('Quantité acceptée ou attachée : modification interdite (utilisez une correction tracée).');
    const price = db.prepare('SELECT * FROM prices WHERE id=?').get(merged.price_id) as any;
    if (price.price_kind === 'forfait') throw bad('Prix forfaitaire : l\'avancement se déclare par jalons validés, pas par métré.');
    if (merged.unit && price.unit_norm && !unitsCompatible(merged.unit, price.unit_norm))
      throw bad(`Unité incompatible : saisie « ${merged.unit} », prix ${price.number} en « ${price.unit} »`);
    if (!merged.unit) data.unit = price.unit;
    if (merged.corrects_entry_id) {
      const q = Number(merged.quantity);
      if (!Number.isFinite(q) || q === 0) throw bad('Régularisation : quantité non nulle attendue (négative pour une déduction).');
      const rest = remainingAfterRegularizations(db, merged.corrects_entry_id, old?.id);
      if (rest + q < -1e-9) throw bad(`Régularisation refusée : elle déduirait plus que la quantité de la saisie corrigée (reste ${rest}).`);
    } else if (merged.quantity <= 0) throw bad('La quantité doit être positive (une correction se fait par refus ou nouvelle saisie tracée).');
    if (price.origin === 'supplementaire_non_approuve') warnings.push(`Prix ${price.number} : travaux supplémentaires non approuvés — non facturables tant que non validés.`);
    if (merged.task_id) {
      const link = db.prepare('SELECT 1 FROM task_prices WHERE task_id=? AND price_id=?').get(merged.task_id, merged.price_id);
      if (!link) warnings.push('La tâche indiquée n\'est pas liée à ce prix.');
    }
  }
  if (res.key === 'prices') {
    if (merged.unit !== undefined) data.unit_norm = merged.unit ? normalizeUnit(merged.unit) : null;
    if (!old && merged.origin === undefined) data.origin = 'marche';
  }
  if (res.key === 'hour_allocations') {
    const a = db.prepare('SELECT * FROM attendance WHERE id=?').get(merged.attendance_id) as any;
    const avail = (a.hours_normal + a.hours_overtime - a.unproductive_hours) * (a.headcount || 1);
    const used = (db.prepare('SELECT coalesce(sum(hours),0) s FROM hour_allocations WHERE attendance_id=? AND id<>?').get(merged.attendance_id, old?.id ?? -1) as any).s;
    if (used + Number(merged.hours) > avail + 1e-9)
      throw bad(`Double comptage évité : ${used + Number(merged.hours)} h allouées pour ${avail} h productives pointées.`);
    if (!merged.task_id && !merged.price_id) throw bad('Indiquez une tâche ou un prix.');
  }
  if (res.key === 'attendance') {
    if (merged.worker_id && merged.headcount > 1) throw bad('Une ligne nominative compte un seul ouvrier (effectif = 1).');
    if (merged.worker_id) {
      data.headcount = 1;
      const rep = db.prepare('SELECT date FROM daily_reports WHERE id=?').get(merged.report_id) as any;
      const dup = db.prepare(`SELECT a.id FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE a.worker_id=? AND r.date=? AND a.id<>?`).get(merged.worker_id, rep.date, old?.id ?? -1);
      if (dup) throw conflict('Cet ouvrier est déjà pointé ce jour : répartissez ses heures par l\'allocation, ne le pointez pas deux fois.');
    }
    if (!merged.present) { data.hours_normal = data.hours_normal ?? 0; }
    const total = Number(merged.hours_normal ?? 0) + Number(merged.hours_overtime ?? 0);
    if (Number(merged.unproductive_hours ?? 0) > total) throw bad('Les heures improductives dépassent les heures pointées.');
    if (total > 16) warnings.push('Plus de 16 h pointées sur la journée : vérifier.');
  }
  if (res.key === 'dependencies') {
    if (merged.pred_id === merged.succ_id) throw bad('Une tâche ne peut pas dépendre d\'elle-même.');
    const deps = db.prepare('SELECT pred_id, succ_id FROM dependencies WHERE project_id=? AND id<>?').all(ctx.pid, old?.id ?? -1) as any[];
    deps.push({ pred_id: merged.pred_id, succ_id: merged.succ_id });
    const cyc = findCycle(deps.map(d => [d.pred_id, d.succ_id]));
    if (cyc) {
      const names = cyc.map(id => (db.prepare('SELECT name FROM tasks WHERE id=?').get(id) as any)?.name ?? id);
      throw conflict(`Dépendance refusée : elle crée un cycle (${names.join(' → ')})`, { cycle: cyc });
    }
    const isAncestor = (a: number, b: number) => { // a est-il parent de b ?
      let cur = (db.prepare('SELECT parent_id FROM tasks WHERE id=?').get(b) as any)?.parent_id;
      while (cur) { if (cur === a) return true; cur = (db.prepare('SELECT parent_id FROM tasks WHERE id=?').get(cur) as any)?.parent_id; }
      return false;
    };
    if (isAncestor(merged.pred_id, merged.succ_id) || isAncestor(merged.succ_id, merged.pred_id))
      throw bad('Dépendance impossible entre une tâche récapitulative et l\'une de ses sous-tâches.');
  }
  if (res.key === 'tasks') {
    if (merged.kind === 'preparation' || merged.kind === 'controle' || merged.kind === 'jalon' || merged.kind === 'resume') {
      if (data.valued === undefined && !old) data.valued = 0;
      if (merged.valued) warnings.push('Tâche de préparation/contrôle marquée valorisable : vérifier (aucune facturation propre attendue).');
    }
    if (merged.kind === 'jalon') data.duration_days = 0;
    if (merged.kind === 'interface' && !old) data.out_of_scope = 1;
    if (data.parent_id && old && data.parent_id === old.id) throw bad('Une tâche ne peut pas être sa propre parente.');
  }
  if (res.key === 'task_prices') {
    const task = db.prepare('SELECT valued, kind FROM tasks WHERE id=?').get(merged.task_id) as any;
    if (!task.valued && merged.role !== 'reference') { data.role = 'reference'; warnings.push('Tâche non valorisable : lien enregistré comme « référence » (aucune facturation).'); }
    const dupLink = db.prepare('SELECT id FROM task_prices WHERE task_id=? AND price_id=? AND location_id IS ? AND id<>?').get(merged.task_id, merged.price_id, merged.location_id ?? null, old?.id ?? -1);
    if (dupLink) throw conflict('Ce prix est déjà lié à cette tâche pour cette localisation : modifiez l\'allocation existante (pas de double lien).');
    const price = db.prepare('SELECT * FROM prices WHERE id=?').get(merged.price_id) as any;
    const variation = (db.prepare(`SELECT coalesce(sum(cl.qty_variation),0) v FROM change_lines cl JOIN changes c ON c.id=cl.change_id WHERE cl.price_id=? AND c.status='approuve'`).get(price.id) as any).v;
    const revised = price.contract_qty == null ? null : price.contract_qty + variation;
    const alloc = (db.prepare(`SELECT coalesce(sum(allocated_qty),0) s FROM task_prices WHERE price_id=? AND role='production' AND id<>?`).get(price.id, old?.id ?? -1) as any).s
      + (merged.role !== 'reference' ? Number(merged.allocated_qty ?? 0) : 0);
    if (revised != null && alloc > revised + 1e-9) warnings.push(`Allocations du prix ${price.number} (${alloc}) supérieures à la quantité révisée (${revised}) : risque de double comptage.`);
    if (price.price_kind === 'forfait' && merged.allocated_qty != null) warnings.push('Prix forfaitaire : la quantité allouée n\'est pas un métré ; l\'avancement suit les jalons.');
  }
  if (res.key === 'finance_params' && old && data.value !== undefined && data.value !== old.value) {
    data.status = 'a_valider'; data.validated_by = null; data.validated_at = null;
  }
  if (res.key === 'revision_formulas') {
    const { errors } = checkFormula(merged);
    if (errors.length) throw bad(`Formule de révision : ${errors.join(' ; ')}`);
    if (old && ['lot_id', 'fixed_part', 'terms', 'base_month', 'month_rule', 'k_decimals'].some(k => data[k] !== undefined && data[k] !== old[k])) {
      data.status = 'a_valider'; data.validated_by = null; data.validated_at = null;
      if (old.status === 'valide') warnings.push('Formule modifiée : elle est remise « à valider » et ne s\'applique plus jusqu\'à sa validation.');
    }
  }
  if (res.key === 'revision_indices') {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(merged.month ?? ''))) throw bad('Mois au format AAAA-MM');
    if (!(Number(merged.value) > 0)) throw bad('Valeur d\'index positive attendue');
    if (!String(merged.source ?? '').trim()) throw bad('Source obligatoire (publication officielle consultée)');
    if (old) warnings.push('Index modifié : les situations en brouillon doivent être régénérées ; les situations approuvées restent figées.');
  }
  if (res.key === 'penalties' && old && old.status !== 'constatee') throw conflict('Pénalité décidée ou annulée : modification impossible (annulez-la ou saisissez une nouvelle pénalité).');
  if (res.key === 'stock_moves' && Number(merged.quantity) <= 0) throw bad('La quantité d\'un mouvement est positive ; le type indique le sens.');
  if (res.key === 'deliveries' && merged.qty_conform != null && merged.qty_conform + (merged.qty_rejected ?? 0) > merged.qty_delivered + 1e-9)
    throw bad('Conforme + refusé ne peut pas dépasser la quantité livrée.');
  if (res.key === 'material_prices') {
    const m = db.prepare('SELECT unit FROM materials WHERE id=?').get(merged.material_id) as any;
    if (!merged.ratio_source) warnings.push(`Ratio sans source : à justifier (unité matériau : ${m.unit}).`);
  }
  if (res.key === 'materials' && merged.waste_rate_pct != null && !merged.waste_justification) throw bad('Un taux de perte doit être justifié.');
  if (res.key === 'calendars' && merged.workdays && !/^[01]{7}$/.test(merged.workdays)) throw bad('Jours travaillés : 7 caractères 0/1 du lundi au dimanche.');
  if (res.key === 'scenarios' && merged.modifications) {
    try { if (!Array.isArray(JSON.parse(merged.modifications))) throw 0; } catch { throw bad('Modifications : JSON tableau attendu.'); }
    if (old) { data.status = 'propose'; }
  }
  if (res.key === 'document_hierarchy' && !String(merged.source_reference ?? '').trim()) throw bad('La hiérarchie doit citer la clause du marché qui l\'établit.');
  return warnings;
}

function priceHistory(ctx: Ctx, old: any, data: Record<string, unknown>, reason?: string) {
  const ins = ctx.db.prepare('INSERT INTO price_history(price_id,field,old_value,new_value,source,reason,changed_by) VALUES (?,?,?,?,?,?,?)');
  for (const [k, v] of Object.entries(data)) {
    if (k === 'unit_norm') continue;
    if (String(old[k] ?? '') !== String(v ?? '')) ins.run(old.id, k, old[k] == null ? null : String(old[k]), v == null ? null : String(v), 'correction manuelle', reason ?? null, ctx.user.id);
  }
}

export default async function crudRoutes(app: FastifyInstance) {
  const getRes = (key: string) => { const r = RESOURCE_MAP[key]; if (!r) throw notFound('Ressource inconnue'); return r; };

  app.get('/api/p/:pid/r/:res', async (req) => {
    const ctx = projectCtx(req);
    const res = getRes((req.params as any).res);
    const q = req.query as Record<string, string>;
    const where: string[] = [`${res.projectExpr} = ?`];
    const args: unknown[] = [ctx.pid];
    for (const fd of res.fields) {
      if (q[fd.name] === undefined) continue;
      if (q[fd.name] === 'null') { where.push(`t.${fd.name} IS NULL`); continue; }
      where.push(`t.${fd.name} = ?`); args.push(coerce(fd, q[fd.name]));
    }
    if (q.id) { where.push('t.id = ?'); args.push(Number(q.id)); }
    if (q.q) {
      const texts = res.fields.filter(x => x.type === 'text' || x.type === 'textarea').map(x => `t.${x.name} LIKE ?`);
      if (texts.length) { where.push(`(${texts.join(' OR ')})`); texts.forEach(() => args.push(`%${q.q}%`)); }
    }
    const label = LABEL_SQL[res.key] ?? `t.${res.labelField}`;
    if (q.mode === 'options') {
      return ctx.db.prepare(`SELECT t.id, ${label} AS label FROM ${res.table} t WHERE ${where.join(' AND ')} ORDER BY ${res.orderBy ? res.orderBy.split(',').map(s => 't.' + s.trim()).join(',') : 't.id'}`).all(...args);
    }
    const limit = Math.min(Number(q.limit) || 5000, 20000);
    const order = res.orderBy ? res.orderBy.split(',').map(s => 't.' + s.trim()).join(',') : 't.id';
    return ctx.db.prepare(`SELECT t.*, ${label} AS _label FROM ${res.table} t WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${limit}`).all(...args);
  });

  app.get('/api/p/:pid/r/:res/:id', async (req) => {
    const ctx = projectCtx(req);
    const res = getRes((req.params as any).res);
    const id = Number((req.params as any).id);
    if (rowProject(ctx, res, id) !== ctx.pid) throw notFound();
    return ctx.db.prepare(`SELECT * FROM ${res.table} WHERE id=?`).get(id);
  });

  app.post('/api/p/:pid/r/:res', async (req) => {
    const ctx = projectCtx(req);
    const res = getRes((req.params as any).res);
    requireWrite(ctx, res.write);
    if (NO_GENERIC_CREATE.has(res.key)) throw forbidden('Création réservée au workflow dédié');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const data = sanitize(res, body, true);
    checkRefs(ctx, res, data);
    const result = ctx.db.transaction(() => {
      const warnings = businessRules(ctx, res, data, null);
      if (res.projectExpr === 't.project_id') data.project_id = ctx.pid;
      if (res.key === 'quantity_entries') data.declared_by = ctx.user.id;
      if (res.key === 'daily_reports') data.author_id = ctx.user.id;
      if (res.key === 'purchase_requests') data.requested_by = ctx.user.id;
      if (res.key === 'penalties') { data.created_by = ctx.user.id; data.status = 'constatee'; }
      const cols = Object.keys(data);
      const info = ctx.db.prepare(`INSERT INTO ${res.table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(c => data[c] as any));
      const row = ctx.db.prepare(`SELECT * FROM ${res.table} WHERE id=?`).get(info.lastInsertRowid);
      audit(ctx.db, { projectId: ctx.pid, userId: ctx.user.id, action: 'create', entityType: res.key, entityId: Number(info.lastInsertRowid), after: row });
      return { row, warnings };
    })();
    return { ...(result.row as object), _warnings: result.warnings };
  });

  app.patch('/api/p/:pid/r/:res/:id', async (req) => {
    const ctx = projectCtx(req);
    const res = getRes((req.params as any).res);
    requireWrite(ctx, res.write);
    if (NO_GENERIC_UPDATE.has(res.key)) throw forbidden('Modification réservée au workflow dédié');
    const id = Number((req.params as any).id);
    if (rowProject(ctx, res, id) !== ctx.pid) throw notFound();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const data = sanitize(res, body, false);
    checkRefs(ctx, res, data);
    const result = ctx.db.transaction(() => {
      const old = ctx.db.prepare(`SELECT * FROM ${res.table} WHERE id=?`).get(id) as any;
      const warnings = businessRules(ctx, res, data, old);
      if (res.key === 'prices') {
        priceHistory(ctx, old, data, body._reason as string | undefined);
        const significant = ['number', 'designation', 'unit', 'unit_price', 'contract_qty', 'price_kind'].some(k => k in data && String(data[k] ?? '') !== String(old[k] ?? ''));
        if (significant && old.extraction_status === 'valide') { data.extraction_status = 'corrige'; data.validated_by = null; data.validated_at = null; warnings.push('Prix modifié : il doit être revalidé.'); }
        else if (significant && old.extraction_status === 'extrait') data.extraction_status = 'corrige';
      }
      const cols = Object.keys(data);
      if (cols.length) ctx.db.prepare(`UPDATE ${res.table} SET ${cols.map(c => `${c}=?`).join(',')} WHERE id=?`).run(...cols.map(c => data[c] as any), id);
      const row = ctx.db.prepare(`SELECT * FROM ${res.table} WHERE id=?`).get(id);
      audit(ctx.db, { projectId: ctx.pid, userId: ctx.user.id, action: 'update', entityType: res.key, entityId: id, before: old, after: row, reason: body._reason as string | undefined });
      return { row, warnings };
    })();
    return { ...(result.row as object), _warnings: result.warnings };
  });

  app.delete('/api/p/:pid/r/:res/:id', async (req) => {
    const ctx = projectCtx(req);
    const res = getRes((req.params as any).res);
    requireWrite(ctx, res.write);
    if (res.noDelete || NO_GENERIC_UPDATE.has(res.key)) throw forbidden('Suppression non autorisée pour cet élément (historique à conserver)');
    const id = Number((req.params as any).id);
    if (rowProject(ctx, res, id) !== ctx.pid) throw notFound();
    const old = ctx.db.prepare(`SELECT * FROM ${res.table} WHERE id=?`).get(id) as any;
    if (res.key === 'quantity_entries' && (old.status !== 'declaree' || old.attachment_id)) throw conflict('Seule une quantité déclarée non attachée peut être supprimée.');
    businessRules(ctx, res, {}, old);
    try {
      ctx.db.prepare(`DELETE FROM ${res.table} WHERE id=?`).run(id);
    } catch (e) {
      if (String((e as Error).message).includes('FOREIGN KEY')) throw conflict('Élément utilisé ailleurs : suppression impossible.');
      throw e;
    }
    audit(ctx.db, { projectId: ctx.pid, userId: ctx.user.id, action: 'delete', entityType: res.key, entityId: id, before: old });
    return { ok: true };
  });

  app.get('/api/p/:pid/meta/permissions', async (req) => {
    const ctx = projectCtx(req);
    const write = Object.fromEntries(Object.values(RESOURCE_MAP).map(r => [r.key, r.write.includes(ctx.role)]));
    const { ACTIONS } = await import('../../../shared/resources.js');
    const actions = Object.fromEntries(Object.keys(ACTIONS).map(a => [a, can(ctx, a as any)]));
    return { role: ctx.role, write, actions };
  });
}
