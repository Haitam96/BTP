// Import en ligne de commande d'une pièce de marché dans un projet (réel), avec prévisualisation :
// rien n'entre au référentiel avant la validation humaine dans l'application.
// Usage :
//   npm run import:piece -- --projet CODE-PROJET --nom-projet "…" --utilisateur vous@exemple.ma \
//     --type CPS --titre "CPS du marché" --version 20260706 --fichier chemin/vers/piece.docx --cibles prix,clauses [--source "texte"]
import fs from 'node:fs';
import path from 'node:path';
import { openDb, migrate } from '../lib/db.js';
import { DB_PATH, STORAGE_DIR } from '../config.js';
import { validateUpload, storeFile, safeName } from '../lib/files.js';
import { audit } from '../lib/audit.js';
import { createBatch } from '../services/imports.js';
import type { Ctx } from '../lib/auth.js';

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const need = (k: string) => { const v = opt(k); if (!v) { console.error(`Option manquante : --${k}`); process.exit(1); } return v; };

const code = need('projet'), email = need('utilisateur').toLowerCase(), kind = need('type'), title = need('titre'), version = need('version'), file = need('fichier');
const cibles = (opt('cibles') ?? 'prix').split(',').map(s => s.trim()) as ('prix' | 'quantites' | 'clauses')[];
const db = openDb(DB_PATH); migrate(db);
const user = db.prepare('SELECT * FROM users WHERE email=?').get(email) as any;
if (!user) { console.error(`Utilisateur ${email} inconnu : créez-le d'abord (npm run create-admin -- ${email} "Nom").`); process.exit(1); }

let project = db.prepare('SELECT * FROM projects WHERE code=?').get(code) as any;
if (!project) {
  const pid = Number(db.prepare('INSERT INTO projects(code,name,is_demo,currency) VALUES (?,?,0,?)').run(code, opt('nom-projet') ?? code, opt('devise') ?? 'MAD').lastInsertRowid);
  db.prepare('INSERT INTO project_members(project_id,user_id,role) VALUES (?,?,?)').run(pid, user.id, 'admin_projet');
  const cal = db.prepare(`INSERT INTO calendars(project_id,name,workdays,status,notes) VALUES (?,?,?,?,?)`).run(pid, 'Calendrier chantier', '1111110', 'a_confirmer', 'Hypothèse : lundi à samedi. À confirmer.');
  db.prepare('UPDATE projects SET default_calendar_id=? WHERE id=?').run(cal.lastInsertRowid, pid);
  audit(db, { projectId: pid, userId: user.id, action: 'project_create', entityType: 'projects', entityId: pid, after: { code, via: 'cli' } });
  project = db.prepare('SELECT * FROM projects WHERE id=?').get(pid);
  console.log(`Projet ${code} créé (id ${pid}).`);
}
if (project.is_demo) { console.error('Refus : le projet cible est un projet de démonstration.'); process.exit(1); }
const ctx: Ctx = { db, user, pid: project.id, role: 'admin_projet' };

const buf = fs.readFileSync(file);
const { mime } = validateUpload(path.basename(file), buf);
const { sha, stored } = storeFile(STORAGE_DIR, project.id, buf);
let doc = db.prepare('SELECT * FROM documents WHERE project_id=? AND title=?').get(project.id, title) as any;
if (!doc) doc = { id: Number(db.prepare('INSERT INTO documents(project_id,kind,title,reference) VALUES (?,?,?,?)').run(project.id, kind, title, opt('reference') ?? null).lastInsertRowid) };
let ver = db.prepare('SELECT v.* FROM document_versions v JOIN files f ON f.id=v.file_id WHERE v.document_id=? AND f.sha256=?').get(doc.id, sha) as any;
if (ver) console.log(`Version déjà présente (même empreinte SHA-256) : v${ver.version_label}.`);
else {
  const fid = Number(db.prepare('INSERT INTO files(project_id,file_name,stored_name,mime,size,sha256,uploaded_by,caption) VALUES (?,?,?,?,?,?,?,?)')
    .run(project.id, safeName(path.basename(file)), stored, mime, buf.length, sha, user.id, opt('source') ?? null).lastInsertRowid);
  db.prepare(`UPDATE document_versions SET status='remplacee' WHERE document_id=? AND status='courante'`).run(doc.id);
  const vid = Number(db.prepare('INSERT INTO document_versions(document_id,version_label,file_id,status,uploaded_by,notes) VALUES (?,?,?,?,?,?)')
    .run(doc.id, version, fid, 'courante', user.id, `${opt('source') ?? 'Import en ligne de commande'} — SHA-256 ${sha}`).lastInsertRowid);
  ver = db.prepare('SELECT * FROM document_versions WHERE id=?').get(vid);
  audit(db, { projectId: project.id, userId: user.id, action: 'file_upload', entityType: 'document_versions', entityId: vid, after: { file, sha } });
  console.log(`Pièce enregistrée : ${title} v${version} (${buf.length} octets, SHA-256 ${sha}).`);
}
for (const c of cibles) {
  const r: any = await createBatch(ctx, STORAGE_DIR, ver.id, c);
  if (c === 'clauses') console.log(`Clauses : ${r.clauses} repérée(s), toutes « à valider ».`);
  else console.log(`Import ${c} #${r.id} (${r.parser}) : ${r.stats.total} lignes — ${r.stats.accepter ?? 0} à accepter, ${r.stats.a_verifier ?? 0} à vérifier, ${r.stats.ignorer ?? 0} ignorées. Validation à faire dans l'application.`);
  for (const m of r.messages ?? []) console.log(`  • ${m}`);
}
db.close();
