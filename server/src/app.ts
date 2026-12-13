import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate, type DB } from './lib/db.js';
import { userFromToken } from './lib/auth.js';
import { HttpError } from './lib/errors.js';
import { MAX_UPLOAD } from './lib/files.js';
import coreRoutes from './routes/core.js';
import crudRoutes from './routes/crud.js';
import workflowRoutes from './routes/workflows.js';
import analyticsRoutes from './routes/analytics.js';
import exportRoutes from './routes/exports.js';
import complementRoutes from './routes/complements.js';

export interface AppOptions { dbPath: string; storageDir: string; logger?: boolean; serveWeb?: boolean }

export async function buildApp(opts: AppOptions) {
  const db: DB = openDb(opts.dbPath);
  migrate(db);
  fs.mkdirSync(opts.storageDir, { recursive: true });
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024 });
  app.decorate('db', db);
  app.decorate('storageDir', opts.storageDir);
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD, files: 1 } });

  app.addHook('onRequest', async (req, reply) => {
    (req as any).user = userFromToken(db, req.cookies?.sid);
    // Protection CSRF simple : les écritures API exigent un en-tête posé par le client JavaScript.
    if (req.url.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.url !== '/api/auth/login') {
      if (req.headers['x-requested-with'] !== 'pilotage') return reply.code(403).send({ error: 'Requête refusée (en-tête de sécurité manquant)' });
    }
  });
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'same-origin');
    return payload;
  });
  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, details: err.details });
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: 'Fichier trop volumineux (25 Mo max.)' });
    const msg = String(err.message ?? '');
    if (msg.includes('UNIQUE constraint failed')) return reply.code(409).send({ error: 'Doublon : un élément avec la même clé existe déjà (ex. numéro de prix, code, version).' });
    if (msg.includes('CHECK constraint failed')) return reply.code(400).send({ error: 'Valeur non autorisée (contrôle de cohérence de la base).' });
    if (msg.includes('FOREIGN KEY constraint failed')) return reply.code(409).send({ error: 'Référence invalide ou élément encore utilisé.' });
    if (err.validation) return reply.code(400).send({ error: msg });
    req.log.error(err);
    return reply.code(500).send({ error: 'Erreur interne. Le détail est consigné dans le journal du serveur.' });
  });

  await app.register(coreRoutes);
  await app.register(crudRoutes);
  await app.register(workflowRoutes);
  await app.register(analyticsRoutes);
  await app.register(exportRoutes);
  await app.register(complementRoutes);
  app.get('/api/health', async () => ({ ok: true }));

  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
  if (opts.serveWeb && fs.existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist });
    app.setNotFoundHandler((req, reply) => req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Route inconnue' }) : reply.sendFile('index.html'));
  }
  app.addHook('onClose', async () => db.close());
  return app;
}
