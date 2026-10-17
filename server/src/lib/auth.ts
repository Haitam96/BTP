import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { DB } from './db.js';
import { HttpError, forbidden } from './errors.js';
import { ACTIONS, type ActionName, type Role } from '../../../shared/resources.js';

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt') return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}
export function createSession(db: DB, userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + 12 * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)').run(token, userId, exp);
  return token;
}

export interface User { id: number; email: string; name: string; is_superadmin: number }
export function userFromToken(db: DB, token?: string): User | null {
  if (!token) return null;
  const row = db.prepare(`SELECT u.id,u.email,u.name,u.is_superadmin FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token=? AND s.expires_at > ? AND u.active=1`).get(token, new Date().toISOString()) as User | undefined;
  return row ?? null;
}

export interface Ctx { db: DB; user: User; pid: number; role: Role }

/** Vérifie côté serveur l'appartenance au projet et renvoie le contexte. */
export function projectCtx(req: FastifyRequest): Ctx {
  const user = (req as any).user as User | null;
  if (!user) throw new HttpError(401, 'Authentification requise');
  const pid = Number((req.params as any).pid);
  if (!Number.isInteger(pid)) throw new HttpError(400, 'Projet invalide');
  const db = (req.server as any).db as DB;
  const exists = db.prepare('SELECT id FROM projects WHERE id=?').get(pid);
  if (!exists) throw new HttpError(404, 'Projet introuvable');
  const m = db.prepare('SELECT role FROM project_members WHERE project_id=? AND user_id=?').get(pid, user.id) as { role: Role } | undefined;
  // Le super-administrateur de la plateforme est traité comme administrateur de projet.
  const role: Role | undefined = m?.role ?? (user.is_superadmin ? 'admin_projet' : undefined);
  if (!role) throw new HttpError(403, 'Vous n\'êtes pas membre de ce projet');
  return { db, user, pid, role };
}

export function can(ctx: Ctx, action: ActionName): boolean {
  return (ACTIONS[action] as Role[]).includes(ctx.role);
}
export function requireAction(ctx: Ctx, action: ActionName) {
  if (!can(ctx, action)) throw forbidden(`Action « ${action} » réservée aux rôles : ${(ACTIONS[action] as string[]).join(', ')}`);
}
export function requireWrite(ctx: Ctx, roles: Role[]) {
  if (!roles.includes(ctx.role)) throw forbidden();
}
