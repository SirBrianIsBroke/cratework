import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../src/server/store';
import { cleanCsv, messyCsv } from '../src/shared/fixtures';
let store: Store;
let directory: string;
const upload = (csv = cleanCsv) => {
  const { batchId } = store.upload('alice', 'delivery.csv', Buffer.from(csv));
  return store.state('alice', batchId).batch!;
};
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cratework-test-'));
  store = new Store(join(directory, 'test.db'));
});
afterEach(() => {
  store.close();
  rmSync(directory, { recursive: true, force: true });
});
describe('import transactions', () => {
  it('stages an accurate before-and-after preview without touching the catalog', () => {
    const before = store.state('alice').catalog;
    const batch = upload();
    expect(batch.review).toMatchObject({
      added: 3,
      updated: 2,
      unchanged: 1,
      invalid: 0,
      ready: true,
    });
    expect(batch.review.rows[0].before?.price).toBe(2600);
    expect(batch.review.rows[0].after?.price).toBe(2700);
    expect(batch.review.rows[0].changed).toEqual(['price', 'stock']);
    expect(store.state('alice').catalog).toEqual(before);
  });
  it('refuses the entire invalid delivery instead of silently skipping bad rows', () => {
    const before = store.state('alice').catalog;
    const batch = upload(messyCsv);
    expect(() => store.commit('alice', batch.id, batch.previewToken)).toThrow('Every row');
    expect(store.state('alice').catalog).toEqual(before);
    expect(store.state('alice').batch?.receipt).toBeNull();
  });
  it('requires a new review for a changed mapping and invalidates the old token', () => {
    const batch = upload(cleanCsv.replace('Item Code', 'Supplier Ref'));
    expect(batch.review.ready).toBe(false);
    store.preview('alice', batch.id, { ...batch.mapping, sku: 0 }, batch.version);
    const next = store.state('alice').batch!;
    expect(next.review.ready).toBe(true);
    expect(() => store.commit('alice', batch.id, batch.previewToken)).toThrow('preview changed');
    expect(() => store.preview('alice', batch.id, next.mapping, batch.version)).toThrow(
      'Another tab',
    );
  });
  it('detects catalog drift from another database connection before committing', () => {
    const batch = upload();
    const other = new Store(join(directory, 'test.db'));
    try {
      other.edit('alice', 'QR-001', '35.00', '8', 0);
    } finally {
      other.close();
    }
    expect(() => store.commit('alice', batch.id, batch.previewToken)).toThrow('catalog changed');
    expect(store.state('alice').catalog).toHaveLength(4);
    store.preview('alice', batch.id, batch.mapping, batch.version);
    const current = store.state('alice').batch!;
    expect(current.review.rows[0].before?.price).toBe(3500);
    expect(store.commit('alice', batch.id, current.previewToken).receipt.updated).toBe(2);
  });
  it('replays one durable commit receipt across server restarts', () => {
    const batch = upload();
    const first = store.commit('alice', batch.id, batch.previewToken);
    store.close();
    store = new Store(join(directory, 'test.db'));
    expect(store.commit('alice', batch.id, batch.previewToken)).toEqual({
      ...first,
      replayed: true,
    });
    expect(store.state('alice')).toMatchObject({ revision: 1 });
    expect(store.state('alice').catalog).toHaveLength(7);
  });
  it('keeps unchanged records and all-no-op deliveries at their current versions', () => {
    const batch = upload();
    store.commit('alice', batch.id, batch.previewToken);
    expect(store.state('alice').catalog.find((r) => r.sku === 'QR-002')?.version).toBe(0);
    const second = upload();
    expect(second.review.unchanged).toBe(6);
    store.commit('alice', second.id, second.previewToken);
    expect(store.state('alice').revision).toBe(1);
  });
  it('rolls back earlier writes when a later database write fails', () => {
    const before = store.state('alice');
    const batch = upload();
    store.db.exec(
      "CREATE TRIGGER fail_import BEFORE INSERT ON catalog WHEN NEW.sku='QR-006' BEGIN SELECT RAISE(ABORT,'injected disk-side failure'); END;",
    );
    expect(() => store.commit('alice', batch.id, batch.previewToken)).toThrow('injected');
    const after = store.state('alice');
    expect(after.catalog).toEqual(before.catalog);
    expect(after.revision).toBe(0);
    expect(after.batch?.receipt).toBeNull();
    expect(after.batch?.status).toBe('staged');
  });
  it('restores earlier values, removes created records, and replays undo safely', () => {
    const before = store.state('alice').catalog.map(({ version, ...record }) => {
      void version;
      return record;
    });
    const batch = upload();
    const { receipt } = store.commit('alice', batch.id, batch.previewToken);
    const undo = store.undo('alice', batch.id, receipt.id);
    expect(store.undo('alice', batch.id, receipt.id)).toEqual({ ...undo, replayed: true });
    const after = store.state('alice');
    expect(after.batch?.status).toBe('undone');
    expect(after.revision).toBe(2);
    expect(
      after.catalog.map(({ version, ...record }) => {
        void version;
        return record;
      }),
    ).toEqual(before);
    expect(() => store.commit('alice', batch.id, batch.previewToken)).toThrow('undone');
  });
  it('blocks the entire undo if any affected record has a newer edit', () => {
    const batch = upload();
    const { receipt } = store.commit('alice', batch.id, batch.previewToken);
    store.edit('alice', 'QR-007', '29.00', '20', 1);
    const before = store.state('alice');
    expect(() => store.undo('alice', batch.id, receipt.id)).toThrow('newer edit');
    expect(store.state('alice')).toEqual(before);
  });
  it('allows undo when newer changes affect only unrelated or unchanged records', () => {
    const batch = upload();
    const { receipt } = store.commit('alice', batch.id, batch.previewToken);
    store.edit('alice', 'QR-002', '90.00', '5', 0);
    store.undo('alice', batch.id, receipt.id);
    expect(store.state('alice').catalog.find((r) => r.sku === 'QR-002')?.price).toBe(9000);
    expect(store.state('alice').catalog).toHaveLength(4);
  });
  it('protects record edits with optimistic versions and exact numeric validation', () => {
    store.state('alice');
    store.edit('alice', 'QR-001', '0.10', '3', 0);
    expect(() => store.edit('alice', 'QR-001', '35.00', '8', 0)).toThrow('another tab');
    expect(() => store.edit('alice', 'QR-001', '0.999', '-1', 1)).toThrow('Check the price');
    expect(store.state('alice').catalog[0].price).toBe(10);
  });
  it('isolates catalog changes, receipts, and imports by workspace', () => {
    const batch = upload();
    store.state('bob');
    expect(() => store.state('bob', batch.id)).toThrow('not available');
    expect(() => store.commit('bob', batch.id, batch.previewToken)).toThrow('not available');
    store.commit('alice', batch.id, batch.previewToken);
    expect(store.state('bob').catalog).toHaveLength(4);
    expect(store.state('bob').batches).toEqual([]);
  });
});
