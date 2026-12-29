import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/server/store';
import { createApp } from '../src/server/app';
import { cleanCsv } from '../src/shared/fixtures';
let store: Store;
let app: Awaited<ReturnType<typeof createApp>>;
let cookie: string;
beforeEach(async () => {
  store = new Store(':memory:');
  app = await createApp(store);
  const session = await app.inject({ method: 'GET', url: '/api/state' });
  cookie = String(session.headers['set-cookie']).split(';')[0];
});
afterEach(async () => {
  await app.close();
  store.close();
});
describe('HTTP boundary', () => {
  it('creates an HttpOnly private workspace and uses Secure cookies for an HTTPS origin', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/state' });
    expect(response.headers['set-cookie']).toContain('HttpOnly; SameSite=Strict');
    expect(response.headers['cache-control']).toBe('no-store');
    const secure = await createApp(store, ['https://cratework.example']);
    try {
      expect(
        (await secure.inject({ method: 'GET', url: '/api/state' })).headers['set-cookie'],
      ).toContain('; Secure');
    } finally {
      await secure.close();
    }
  });
  it('accepts CSV bytes and returns the same committed receipt on repeated HTTP requests', async () => {
    const upload = await app.inject({
      method: 'POST',
      url: '/api/imports',
      headers: { cookie, 'content-type': 'text/csv', 'x-file-name': 'delivery%20one.csv' },
      payload: Buffer.from(cleanCsv),
    });
    expect(upload.statusCode).toBe(200);
    const state = await app.inject({ method: 'GET', url: '/api/state', headers: { cookie } });
    const batch = state.json().batch;
    expect(batch.name).toBe('delivery one.csv');
    const request = {
      method: 'POST' as const,
      url: `/api/imports/${batch.id}/commit`,
      headers: { cookie },
      payload: { previewToken: batch.previewToken },
    };
    const first = await app.inject(request);
    const second = await app.inject(request);
    expect(first.statusCode).toBe(200);
    expect(second.json()).toEqual({ ...first.json(), replayed: true });
  });
  it('rejects missing sessions and untrusted mutation origins', async () => {
    expect(
      (await app.inject({ method: 'POST', url: '/api/samples', payload: { kind: 'clean' } }))
        .statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/samples',
          headers: { cookie, origin: 'https://untrusted.example' },
          payload: { kind: 'clean' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/samples',
          headers: { cookie, 'sec-fetch-site': 'cross-site' },
          payload: { kind: 'clean' },
        })
      ).statusCode,
    ).toBe(403);
  });
  it('rejects oversized files, malformed request fields, and encoded invalid filenames', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/imports',
          headers: { cookie, 'content-type': 'text/csv' },
          payload: Buffer.alloc(256 * 1024 + 1),
        })
      ).statusCode,
    ).toBe(413);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/samples',
          headers: { cookie },
          payload: { kind: 'clean', owner: 'someone-else' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/imports',
          headers: { cookie, 'content-type': 'text/csv', 'x-file-name': '%broken' },
          payload: cleanCsv,
        })
      ).statusCode,
    ).toBe(400);
  });
  it('does not expose a foreign import through the HTTP state query', async () => {
    const first = await app.inject({
      method: 'POST',
      url: '/api/samples',
      headers: { cookie },
      payload: { kind: 'clean' },
    });
    const foreign = await app.inject({
      method: 'GET',
      url: `/api/state?batchId=${first.json().batchId}`,
    });
    expect(foreign.statusCode).toBe(404);
  });
});

it('blocks cross-origin reads before issuing a session', async () => {
  const result = await app.inject({
    url: '/api/state',
    headers: { 'sec-fetch-site': 'same-site' },
  });
  expect(result.statusCode).toBe(403);
  expect(result.headers['set-cookie']).toBeUndefined();
});

it('rejects two session cookies on a write', async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/samples',
    headers: { cookie: `${cookie}; ${cookie}` },
    payload: { kind: 'clean' },
  });
  expect(response.statusCode).toBe(401);
});
it('accepts CSV only at the upload route', async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/samples',
    headers: { cookie, 'content-type': 'text/csv' },
    payload: cleanCsv,
  });
  expect(response.statusCode).toBe(415);
});
