// Sauvegarde cohérente : copie en ligne de la base SQLite (API backup) + copie des pièces stockées.
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from '../lib/db.js';
import { DB_PATH, STORAGE_DIR } from '../config.js';
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = path.resolve(process.argv[2] ?? 'backups', stamp);
fs.mkdirSync(dir, { recursive: true });
const db = openDb(DB_PATH);
await db.backup(path.join(dir, 'chantier.sqlite'));
db.close();
fs.cpSync(STORAGE_DIR, path.join(dir, 'storage'), { recursive: true });
fs.writeFileSync(path.join(dir, 'MANIFEST.txt'), `Sauvegarde du ${new Date().toISOString()}\nBase : ${DB_PATH}\nPièces : ${STORAGE_DIR}\n`);
console.log(`Sauvegarde créée : ${dir}`);
