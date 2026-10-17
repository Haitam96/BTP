import { buildApp } from './app.js';
import { DB_PATH, STORAGE_DIR, PORT, HOST } from './config.js';

const app = await buildApp({ dbPath: DB_PATH, storageDir: STORAGE_DIR, logger: true, serveWeb: true });
const n = (app as any).db.prepare('SELECT count(*) n FROM users').get().n;
if (!n) app.log.warn('Aucun utilisateur : lancez « npm run create-admin -- email@domaine "Nom" »  ou « npm run seed:demo ».');
await app.listen({ port: PORT, host: HOST });
