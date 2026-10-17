import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildApp } from '../server/src/app';
import { hashPassword } from '../server/src/lib/auth';

export async function makeApp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chantier-test-'));
  const app = await buildApp({ dbPath: path.join(dir, 'db.sqlite'), storageDir: path.join(dir, 'storage') });
  const db = (app as any).db;
  return { app, db, dir };
}

export function addUser(db: any, email: string, opts: { superadmin?: boolean } = {}) {
  return Number(db.prepare('INSERT INTO users(email,name,password_hash,is_superadmin) VALUES (?,?,?,?)').run(email, email, hashPassword('motdepasse-test'), opts.superadmin ? 1 : 0).lastInsertRowid);
}

export class Client {
  cookie = '';
  constructor(public app: any) {}
  async login(email: string) {
    const r = await this.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'motdepasse-test' } });
    if (r.statusCode !== 200) throw new Error(`login ${email}: ${r.body}`);
    this.cookie = String(r.headers['set-cookie']).split(';')[0];
    return this;
  }
  async call(method: string, url: string, payload?: unknown, expect?: number) {
    const r = await this.app.inject({ method, url, payload: payload as any, headers: { cookie: this.cookie, 'x-requested-with': 'pilotage' } });
    if (expect !== undefined && r.statusCode !== expect) throw new Error(`${method} ${url} → ${r.statusCode} (attendu ${expect}) : ${r.body}`);
    return { status: r.statusCode, body: r.headers['content-type']?.includes('json') ? r.json() : r.rawPayload, headers: r.headers };
  }
  get(url: string, expect = 200) { return this.call('GET', url, undefined, expect).then(r => r.body); }
  post(url: string, payload: unknown = {}, expect = 200) { return this.call('POST', url, payload, expect).then(r => r.body); }
  patch(url: string, payload: unknown = {}, expect = 200) { return this.call('PATCH', url, payload, expect).then(r => r.body); }
  async upload(url: string, fileName: string, content: Buffer, fields: Record<string, string> = {}, expect = 200) {
    const boundary = '----testboundary' + Math.random().toString(16).slice(2);
    const parts: Buffer[] = [];
    for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`));
    const r = await this.app.inject({ method: 'POST', url, payload: Buffer.concat(parts), headers: { cookie: this.cookie, 'x-requested-with': 'pilotage', 'content-type': `multipart/form-data; boundary=${boundary}` } });
    if (r.statusCode !== expect) throw new Error(`upload → ${r.statusCode} : ${r.body}`);
    return r.json();
  }
}

/** Crée un projet de test (non démo) avec un administrateur, et renvoie le client connecté. */
export async function setupProject(app: any, db: any, extra: Record<string, unknown> = {}) {
  addUser(db, 'admin@test.invalid', { superadmin: true });
  const c = await new Client(app).login('admin@test.invalid');
  const p = await c.post('/api/projects', { code: 'TEST-01', name: 'Projet de test automatisé' });
  await c.patch(`/api/p/${p.id}`, { start_date: '2026-11-02', price_tax_regime: 'HT', contract_duration_days: 120, contract_duration_basis: 'calendaires', ...extra });
  return { c, pid: p.id as number };
}

export const csv = (rows: string[][]) => Buffer.from('﻿' + rows.map(r => r.join(';')).join('\r\n'), 'utf8');

export async function importPrices(c: Client, pid: number, file: Buffer, name = 'bpu.csv', kind = 'BPU') {
  const doc = await c.post(`/api/p/${pid}/r/documents`, { kind, title: `Pièce ${kind} de test` });
  await c.upload(`/api/p/${pid}/files`, name, file, { document_id: String(doc.id), version_label: '1' });
  const v = (await c.get(`/api/p/${pid}/r/document_versions?document_id=${doc.id}`))[0];
  return { doc, version: v, batch: await c.post(`/api/p/${pid}/imports`, { document_version_id: v.id, target: kind === 'DQE' ? 'quantites' : 'prix' }) };
}
