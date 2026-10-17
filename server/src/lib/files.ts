// Stockage des pièces jointes : contenu validé par signature binaire, nom de stockage = empreinte SHA-256,
// aucun droit d'exécution, téléchargement toujours en pièce jointe (jamais interprété par le navigateur).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bad } from './errors.js';

export const MAX_UPLOAD = 25 * 1024 * 1024;
const ALLOWED: Record<string, { mime: string; check: (b: Buffer) => boolean }> = {
  pdf: { mime: 'application/pdf', check: b => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', check: b => isZip(b) && !zipHas(b, 'vbaProject.bin') },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', check: b => isZip(b) && !zipHas(b, 'vbaProject.bin') },
  csv: { mime: 'text/csv', check: b => isText(b) },
  txt: { mime: 'text/plain', check: b => isText(b) },
  jpg: { mime: 'image/jpeg', check: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { mime: 'image/jpeg', check: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: 'image/png', check: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  webp: { mime: 'image/webp', check: b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
};
const isZip = (b: Buffer) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const zipHas = (b: Buffer, name: string) => b.includes(Buffer.from(name, 'latin1'));
const isText = (b: Buffer) => !b.subarray(0, 8192).includes(0);

export function validateUpload(fileName: string, buf: Buffer) {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  const rule = ALLOWED[ext];
  if (!rule) throw bad(`Type de fichier refusé (.${ext}). Acceptés : ${Object.keys(ALLOWED).join(', ')}. Les fichiers à macros ou exécutables sont refusés.`);
  if (buf.length === 0) throw bad('Fichier vide');
  if (buf.length > MAX_UPLOAD) throw bad('Fichier trop volumineux (25 Mo max.)');
  if (!rule.check(buf)) throw bad(`Le contenu ne correspond pas à un fichier .${ext} valide (ou contient des macros).`);
  return { ext, mime: rule.mime };
}

export function storeFile(storageDir: string, pid: number, buf: Buffer) {
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const dir = path.join(storageDir, String(pid));
  fs.mkdirSync(dir, { recursive: true });
  const stored = `${sha}.bin`;
  const full = path.join(dir, stored);
  if (!fs.existsSync(full)) fs.writeFileSync(full, buf, { mode: 0o640 });
  return { sha, stored };
}

export function readStored(storageDir: string, pid: number, stored: string): Buffer {
  if (!/^[a-f0-9]{64}\.bin$/.test(stored)) throw bad('Nom de stockage invalide');
  return fs.readFileSync(path.join(storageDir, String(pid), stored));
}

export const safeName = (n: string) => n.replace(/[^\w.\-() àâäçéèêëîïôöùûüÀÂÄÇÉÈÊËÎÏÔÖÙÛÜ]/g, '_').slice(0, 180);
