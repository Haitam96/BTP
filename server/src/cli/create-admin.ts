// Usage : npm run create-admin -- email "Nom complet"   (mot de passe lu dans ADMIN_PASSWORD ou généré)
import crypto from 'node:crypto';
import { openDb, migrate } from '../lib/db.js';
import { hashPassword } from '../lib/auth.js';
import { DB_PATH } from '../config.js';
const [email, name] = process.argv.slice(2);
if (!email) { console.error('Usage : npm run create-admin -- email "Nom"'); process.exit(1); }
const pw = process.env.ADMIN_PASSWORD ?? crypto.randomBytes(9).toString('base64url');
const db = openDb(DB_PATH); migrate(db);
db.prepare('INSERT INTO users(email,name,password_hash,is_superadmin) VALUES (?,?,?,1) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash, is_superadmin=1')
  .run(email.toLowerCase(), name ?? email, hashPassword(pw));
console.log(`Administrateur ${email} prêt.${process.env.ADMIN_PASSWORD ? '' : ` Mot de passe initial : ${pw}`}`);
db.close();
