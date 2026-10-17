import type { DB } from './db.js';

export function audit(db: DB, p: { projectId?: number | null; userId?: number | null; action: string; entityType?: string; entityId?: number | null; before?: unknown; after?: unknown; reason?: string | null }) {
  db.prepare('INSERT INTO audit_log(project_id,user_id,action,entity_type,entity_id,before_json,after_json,reason) VALUES (?,?,?,?,?,?,?,?)')
    .run(p.projectId ?? null, p.userId ?? null, p.action, p.entityType ?? null, p.entityId ?? null,
      p.before === undefined ? null : JSON.stringify(p.before), p.after === undefined ? null : JSON.stringify(p.after), p.reason ?? null);
}
