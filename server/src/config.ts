import path from 'node:path';
export const DB_PATH = process.env.DB_PATH ?? path.resolve('data/chantier.sqlite');
export const STORAGE_DIR = process.env.STORAGE_DIR ?? path.resolve('storage');
export const PORT = Number(process.env.PORT ?? 3000);
export const HOST = process.env.HOST ?? '127.0.0.1';
