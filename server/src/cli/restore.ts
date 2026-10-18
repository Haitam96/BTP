// Restauration : serveur arrêté. Usage : npm run restore -- backups/AAAA-MM-JJTHH-MM-SS
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH, STORAGE_DIR } from '../config.js';
const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, 'chantier.sqlite'))) { console.error('Usage : npm run restore -- <dossier de sauvegarde>'); process.exit(1); }
const keep = fs.existsSync(DB_PATH) ? `${DB_PATH}.avant-restauration-${Date.now()}` : null;
if (keep) fs.copyFileSync(DB_PATH, keep);
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
for (const ext of ['-wal', '-shm']) if (fs.existsSync(DB_PATH + ext)) fs.rmSync(DB_PATH + ext);
fs.copyFileSync(path.join(src, 'chantier.sqlite'), DB_PATH);
if (fs.existsSync(path.join(src, 'storage'))) fs.cpSync(path.join(src, 'storage'), STORAGE_DIR, { recursive: true });
console.log(`Base restaurée depuis ${src}.${keep ? ` Ancienne base conservée : ${keep}` : ''}`);
