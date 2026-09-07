import assert from 'node:assert/strict';
import { Store } from './server/store.js';
import { createApp } from './server/app.js';
const store = new Store(':memory:');
const app = await createApp(store);
try {
  const page = await app.inject({ method: 'GET', url: '/' });
  assert.equal(page.statusCode, 200);
  assert.match(page.body, /Cratework/);
  const session = await app.inject({ method: 'GET', url: '/api/state' });
  const cookie = String(session.headers['set-cookie']).split(';')[0];
  await app.inject({
    method: 'POST',
    url: '/api/samples',
    headers: { cookie },
    payload: { kind: 'clean' },
  });
  const batch = (await app.inject({ method: 'GET', url: '/api/state', headers: { cookie } })).json()
    .batch;
  const applied = await app.inject({
    method: 'POST',
    url: `/api/imports/${batch.id}/commit`,
    headers: { cookie },
    payload: { previewToken: batch.previewToken },
  });
  assert.equal(applied.statusCode, 200);
  assert.equal(applied.json().receipt.added, 3);
  const undo = await app.inject({
    method: 'POST',
    url: `/api/imports/${batch.id}/undo`,
    headers: { cookie },
    payload: { receiptId: applied.json().receipt.id },
  });
  assert.equal(undo.statusCode, 200);
  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/state', headers: { cookie } })).json().catalog
      .length,
    4,
  );
  console.log('Compiled app: page, sample import, atomic apply, and undo passed.');
} finally {
  await app.close();
  store.close();
}
