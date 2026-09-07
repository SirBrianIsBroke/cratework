import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Store } from './server/store.js';
import { cleanCsv, messyCsv } from './shared/fixtures.js';
const store = new Store(':memory:');
try {
  const stage = (csv: string) => {
    const { batchId } = store.upload('demo', 'delivery.csv', Buffer.from(csv));
    return store.state('demo', batchId).batch!;
  };
  const invalid = stage(messyCsv);
  assert.equal(invalid.review.invalid, 5);
  assert.throws(() => store.commit('demo', invalid.id, invalid.previewToken));
  const clean = stage(cleanCsv);
  const { receipt } = store.commit('demo', clean.id, clean.previewToken);
  assert.equal(store.commit('demo', clean.id, clean.previewToken).receipt.id, receipt.id);
  store.edit('demo', 'QR-007', '29.00', '12', 1);
  const snapshot = store.state('demo').catalog;
  assert.throws(() => store.undo('demo', clean.id, receipt.id), /newer edit/);
  assert.deepEqual(store.state('demo').catalog, snapshot);
  const report = {
    generatedAt: new Date().toISOString(),
    invalidRowsBlocked: 5,
    rowsApplied: clean.review.added + clean.review.updated,
    unchangedRows: clean.review.unchanged,
    idempotentReplay: true,
    newerEditProtected: true,
    partialUndo: false,
    passed: true,
  };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/import-proof.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  store.close();
}
