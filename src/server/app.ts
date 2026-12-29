import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { Store } from './store.js';
import { DomainError, MAX_BYTES } from './csv.js';
import { cleanCsv, messyCsv } from '../shared/fixtures.js';

const idSchema = z.object({ id: z.string().uuid() });
const column = z.number().int().min(0).max(19).nullable();
const previewSchema = z
  .object({
    mapping: z
      .object({ sku: column, artist: column, title: column, price: column, stock: column })
      .strict(),
    version: z.number().int().positive(),
  })
  .strict();
function readSession(cookie?: string) {
  const entries = cookie
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('cw_session='));
  if (!entries || entries.length !== 1) return;
  const value = entries[0].slice('cw_session='.length);
  return /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}

export async function createApp(
  store: Store,
  origins = ['http://127.0.0.1:5180', 'http://127.0.0.1:3011'],
) {
  const app = Fastify({ bodyLimit: MAX_BYTES });
  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  app.addContentTypeParser('text/csv', { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  );
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    reply.header('X-Frame-Options', 'DENY');
    if (!request.routeOptions.url?.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
    const originHeader = request.headers.origin;
    const site = request.headers['sec-fetch-site'];
    if (
      (originHeader !== undefined && !origins.includes(originHeader)) ||
      site === 'cross-site' ||
      (site === 'same-site' && !originHeader)
    ) {
      return reply.code(403).send({ code: 'ORIGIN', error: 'Use a same-origin request.' });
    }
    if (request.method === 'POST') {
      const mediaType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
      const expected =
        request.routeOptions.url === '/api/imports' ? 'text/csv' : 'application/json';
      if (mediaType !== expected) {
        return reply.code(415).send({ code: 'TYPE', error: `Expected ${expected}.` });
      }
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof DomainError)
      return reply.code(error.status).send({ error: error.message, code: error.code });
    if (error instanceof z.ZodError)
      return reply
        .code(400)
        .send({ error: 'Check the request fields and try again.', code: 'INPUT' });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500)
      return reply.code(status).send({
        error:
          status === 413
            ? 'Use a CSV of 256 KB or less.'
            : status === 429
              ? 'Slow down a little. Try again shortly.'
              : 'Invalid request.',
        code: 'REQUEST',
      });
    app.log.error(error);
    return reply.code(503).send({
      error:
        'The import desk is unavailable. Your catalog has not been partially updated. Retry or refresh for the latest receipt.',
      code: 'UNAVAILABLE',
    });
  });
  const owner = (cookie: string | undefined) => {
    const session = readSession(cookie);
    if (!session) throw new DomainError(401, 'SESSION', 'Refresh to open your demo workspace.');
    return session;
  };
  app.get('/api/health', async () => ({ status: 'ok', service: 'cratework' }));
  app.get('/api/state', async (request, reply) => {
    let session = readSession(request.headers.cookie);
    if (!session) {
      session = randomBytes(32).toString('hex');
      reply.header(
        'Set-Cookie',
        `cw_session=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${origins.some((o) => o.startsWith('https://')) ? '; Secure' : ''}`,
      );
    }
    const query = z.strictObject({ batchId: z.string().uuid().optional() }).parse(request.query);
    return store.state(session, query.batchId);
  });
  app.post(
    '/api/imports',
    { config: { rateLimit: { max: 12, timeWindow: '1 minute' } } },
    async (request) => {
      if (!Buffer.isBuffer(request.body))
        throw new DomainError(415, 'TYPE', 'Upload the file as text/csv.');
      let name: string;
      try {
        name = decodeURIComponent(String(request.headers['x-file-name'] ?? 'delivery.csv'));
      } catch {
        throw new DomainError(400, 'NAME', 'The filename could not be read.');
      }
      return store.upload(owner(request.headers.cookie), name, request.body);
    },
  );
  app.post('/api/samples', async (request) => {
    const { kind } = z
      .object({ kind: z.enum(['clean', 'messy']) })
      .strict()
      .parse(request.body);
    return store.upload(
      owner(request.headers.cookie),
      `${kind === 'clean' ? 'friday-delivery' : 'needs-a-second-look'}.csv`,
      Buffer.from(kind === 'clean' ? cleanCsv : messyCsv),
    );
  });
  app.post('/api/imports/:id/preview', async (request) => {
    const { id } = idSchema.parse(request.params);
    const { mapping, version } = previewSchema.parse(request.body);
    return store.preview(owner(request.headers.cookie), id, mapping, version);
  });
  app.post('/api/imports/:id/commit', async (request) => {
    const { id } = idSchema.parse(request.params);
    const { previewToken } = z
      .object({ previewToken: z.string().uuid() })
      .strict()
      .parse(request.body);
    return store.commit(owner(request.headers.cookie), id, previewToken);
  });
  app.post('/api/imports/:id/undo', async (request) => {
    const { id } = idSchema.parse(request.params);
    const { receiptId } = z.object({ receiptId: z.string().uuid() }).strict().parse(request.body);
    return store.undo(owner(request.headers.cookie), id, receiptId);
  });
  app.post('/api/catalog/:sku', async (request) => {
    const { sku } = z
      .object({ sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,23}$/) })
      .parse(request.params);
    const body = z
      .object({
        price: z.string().max(12),
        stock: z.string().max(8),
        version: z.number().int().nonnegative(),
      })
      .strict()
      .parse(request.body);
    return store.edit(owner(request.headers.cookie), sku, body.price, body.stock, body.version);
  });
  if (existsSync(resolve('dist/client')))
    await app.register(fastifyStatic, { root: resolve('dist/client') });
  return app;
}
