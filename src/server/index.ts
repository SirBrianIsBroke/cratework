import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Store } from './store.js';
import { createApp } from './app.js';
const path = resolve(process.env.DB_PATH ?? 'data/cratework.db');
mkdirSync(dirname(path), { recursive: true });
const store = new Store(path);
const port = Number(process.env.PORT ?? 3011);
const app = await createApp(
  store,
  process.env.PUBLIC_ORIGIN
    ? [process.env.PUBLIC_ORIGIN]
    : [`http://127.0.0.1:${port}`, 'http://127.0.0.1:5180'],
);
await app.listen({ host: '127.0.0.1', port });
console.log('Cratework import desk listening on', app.server.address());
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    await app.close();
    store.close();
    process.exit(0);
  });
