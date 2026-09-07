import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import {
  DomainError,
  hasControlCharacters,
  inferMapping,
  readCsv,
  reviewRows,
  validateMapping,
} from './csv.js';
import type {
  Batch,
  BatchSummary,
  CatalogRecord,
  Mapping,
  Receipt,
  RecordData,
  Review,
  Workspace,
} from '../shared/types.js';

type StoredBatch = {
  id: string;
  owner: string;
  name: string;
  at: number;
  hash: string;
  headers: string;
  rows: string;
  mapping: string;
  version: number;
  baseRevision: number;
  previewToken: string;
  review: string;
  status: BatchSummary['status'];
  receipt: string | null;
  changes: string | null;
  undoneAt: number | null;
};
type Change = { sku: string; before: CatalogRecord | null; afterVersion: number };
const seed: RecordData[] = [
  { sku: 'QR-001', artist: 'Parlor Weather', title: 'A Place Between', price: 2600, stock: 8 },
  { sku: 'QR-002', artist: 'Paper Satellites', title: 'Soft Systems', price: 2800, stock: 5 },
  { sku: 'QR-003', artist: 'Sunday Static', title: 'Almost Home', price: 2400, stock: 12 },
  { sku: 'QR-004', artist: 'The Narrow Rooms', title: 'Small Hours', price: 2200, stock: 3 },
];
export class Store {
  readonly db: DatabaseSync;
  constructor(
    path: string,
    private clock = Date.now,
  ) {
    this.db = new DatabaseSync(path, { timeout: 5000 });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS workspaces(owner TEXT PRIMARY KEY, revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS catalog(owner TEXT NOT NULL REFERENCES workspaces(owner), sku TEXT NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL, PRIMARY KEY(owner,sku));
      CREATE TABLE IF NOT EXISTS imports(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES workspaces(owner), name TEXT NOT NULL, at INTEGER NOT NULL, hash TEXT NOT NULL, headers TEXT NOT NULL, rows TEXT NOT NULL, mapping TEXT NOT NULL, version INTEGER NOT NULL, baseRevision INTEGER NOT NULL, previewToken TEXT NOT NULL, review TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('staged','applied','undone')), receipt TEXT, changes TEXT, undoneAt INTEGER);
      CREATE INDEX IF NOT EXISTS imports_owner ON imports(owner,at DESC);`);
  }
  close() {
    this.db.close();
  }
  private atomic<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private ensure(owner: string) {
    const inserted = this.db.prepare('INSERT OR IGNORE INTO workspaces VALUES(?,0)').run(owner);
    if (inserted.changes)
      for (const record of seed)
        this.db
          .prepare('INSERT INTO catalog VALUES(?,?,?,0)')
          .run(owner, record.sku, JSON.stringify(record));
  }
  private revision(owner: string) {
    return Number(
      this.db.prepare('SELECT revision FROM workspaces WHERE owner=?').get(owner)!.revision,
    );
  }
  private records(owner: string): CatalogRecord[] {
    return this.db
      .prepare('SELECT data,version FROM catalog WHERE owner=? ORDER BY sku')
      .all(owner)
      .map((row) => ({ ...JSON.parse(String(row.data)), version: Number(row.version) }));
  }
  private stored(owner: string, id: string): StoredBatch {
    const batch = this.db.prepare('SELECT * FROM imports WHERE owner=? AND id=?').get(owner, id) as
      StoredBatch | undefined;
    if (!batch)
      throw new DomainError(404, 'NOT_FOUND', 'That delivery is not available in your workspace.');
    return batch;
  }
  private present(batch: StoredBatch): Batch {
    const review = JSON.parse(batch.review) as Review;
    return {
      id: batch.id,
      name: batch.name,
      at: batch.at,
      status: batch.status,
      count: review.rows.length,
      hash: batch.hash,
      headers: JSON.parse(batch.headers),
      mapping: JSON.parse(batch.mapping),
      version: batch.version,
      baseRevision: batch.baseRevision,
      previewToken: batch.previewToken,
      review,
      receipt: batch.receipt ? JSON.parse(batch.receipt) : null,
      undoneAt: batch.undoneAt,
    };
  }
  state(owner: string, id?: string): Workspace {
    return this.atomic(() => {
      this.ensure(owner);
      const batches = this.db
        .prepare('SELECT * FROM imports WHERE owner=? ORDER BY at DESC, rowid DESC LIMIT 50')
        .all(owner) as StoredBatch[];
      return {
        revision: this.revision(owner),
        catalog: this.records(owner),
        batches: batches.map((b) => ({
          id: b.id,
          name: b.name,
          at: b.at,
          status: b.status,
          count: JSON.parse(b.rows).length,
        })),
        batch: id
          ? this.present(this.stored(owner, id))
          : batches[0]
            ? this.present(batches[0])
            : null,
      };
    });
  }
  upload(owner: string, name: string, bytes: Uint8Array) {
    const { headers, rows } = readCsv(bytes);
    if (!name || name.length > 120 || hasControlCharacters(name))
      throw new DomainError(400, 'NAME', 'Use a filename of 1–120 printable characters.');
    const mapping = inferMapping(headers);
    return this.atomic(() => {
      this.ensure(owner);
      if (
        Number(
          this.db.prepare('SELECT COUNT(*) AS count FROM imports WHERE owner=?').get(owner)!.count,
        ) >= 50
      )
        throw new DomainError(
          409,
          'LIMIT',
          'This demo workspace has reached its 50-delivery limit.',
        );
      const id = randomUUID();
      const review = reviewRows(rows, mapping, this.records(owner));
      this.db
        .prepare('INSERT INTO imports VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          id,
          owner,
          name,
          this.clock(),
          createHash('sha256').update(bytes).digest('hex'),
          JSON.stringify(headers),
          JSON.stringify(rows),
          JSON.stringify(mapping),
          1,
          this.revision(owner),
          randomUUID(),
          JSON.stringify(review),
          'staged',
          null,
          null,
          null,
        );
      return { batchId: id };
    });
  }
  preview(owner: string, id: string, mapping: Mapping, version: number) {
    return this.atomic(() => {
      const batch = this.stored(owner, id);
      if (batch.status !== 'staged')
        throw new DomainError(
          409,
          'STATE',
          'This delivery already has a final receipt. Upload it again for a new review.',
        );
      if (batch.version !== version)
        throw new DomainError(
          409,
          'VERSION',
          'Another tab changed this review. Reload the delivery before continuing.',
        );
      validateMapping(mapping, JSON.parse(batch.headers));
      const review = reviewRows(JSON.parse(batch.rows), mapping, this.records(owner));
      this.db
        .prepare(
          'UPDATE imports SET mapping=?,version=version+1,baseRevision=?,previewToken=?,review=? WHERE owner=? AND id=?',
        )
        .run(
          JSON.stringify(mapping),
          this.revision(owner),
          randomUUID(),
          JSON.stringify(review),
          owner,
          id,
        );
      return { batchId: id };
    });
  }
  commit(owner: string, id: string, token: string) {
    return this.atomic(() => {
      const batch = this.stored(owner, id);
      if (batch.previewToken !== token)
        throw new DomainError(
          409,
          'PREVIEW',
          'The preview changed. Review the latest version before applying.',
        );
      if (batch.status === 'applied')
        return { receipt: JSON.parse(batch.receipt!) as Receipt, replayed: true };
      if (batch.status === 'undone')
        throw new DomainError(
          409,
          'STATE',
          'This import was undone. Upload again to apply a new delivery.',
        );
      if (batch.baseRevision !== this.revision(owner))
        throw new DomainError(
          409,
          'STALE',
          'The catalog changed after this preview. Run the review again before applying.',
        );
      const review = JSON.parse(batch.review) as Review;
      if (!review.ready)
        throw new DomainError(
          422,
          'INVALID',
          'Every row and required column must pass before this delivery can be applied.',
        );
      const revision = this.revision(owner) + (review.added + review.updated > 0 ? 1 : 0);
      const changes: Change[] = [];
      for (const row of review.rows) {
        if (row.action === 'unchanged') continue;
        const after = row.after!;
        this.db
          .prepare(
            'INSERT INTO catalog VALUES(?,?,?,?) ON CONFLICT(owner,sku) DO UPDATE SET data=excluded.data,version=excluded.version',
          )
          .run(owner, after.sku, JSON.stringify(after), revision);
        changes.push({ sku: after.sku, before: row.before, afterVersion: revision });
      }
      const receipt: Receipt = {
        id: randomUUID(),
        batchId: id,
        at: this.clock(),
        revision,
        added: review.added,
        updated: review.updated,
        unchanged: review.unchanged,
      };
      this.db.prepare('UPDATE workspaces SET revision=? WHERE owner=?').run(revision, owner);
      this.db
        .prepare("UPDATE imports SET status='applied',receipt=?,changes=? WHERE owner=? AND id=?")
        .run(JSON.stringify(receipt), JSON.stringify(changes), owner, id);
      return { receipt, replayed: false };
    });
  }
  undo(owner: string, id: string, receiptId: string) {
    return this.atomic(() => {
      const batch = this.stored(owner, id);
      const receipt = batch.receipt ? (JSON.parse(batch.receipt) as Receipt) : null;
      if (!receipt || receipt.id !== receiptId)
        throw new DomainError(
          409,
          'RECEIPT',
          'A matching applied receipt is required to undo this delivery.',
        );
      if (batch.status === 'undone') return { undoneAt: batch.undoneAt, replayed: true };
      const changes = JSON.parse(batch.changes!) as Change[];
      const current = new Map(this.records(owner).map((record) => [record.sku, record]));
      if (changes.some((change) => current.get(change.sku)?.version !== change.afterVersion))
        throw new DomainError(
          409,
          'UNDO_CONFLICT',
          'A record from this import has a newer edit. Nothing was undone; that edit stays safe.',
        );
      const revision = this.revision(owner) + (changes.length ? 1 : 0);
      for (const change of changes) {
        if (change.before) {
          const { version: _oldVersion, ...data } = change.before;
          void _oldVersion;
          this.db
            .prepare('UPDATE catalog SET data=?,version=? WHERE owner=? AND sku=?')
            .run(JSON.stringify(data), revision, owner, change.sku);
        } else
          this.db.prepare('DELETE FROM catalog WHERE owner=? AND sku=?').run(owner, change.sku);
      }
      const undoneAt = this.clock();
      this.db.prepare('UPDATE workspaces SET revision=? WHERE owner=?').run(revision, owner);
      this.db
        .prepare("UPDATE imports SET status='undone',undoneAt=? WHERE owner=? AND id=?")
        .run(undoneAt, owner, id);
      return { undoneAt, replayed: false };
    });
  }
  edit(owner: string, sku: string, price: string, stock: string, version: number) {
    return this.atomic(() => {
      const existing = this.records(owner).find((r) => r.sku === sku);
      if (!existing)
        throw new DomainError(404, 'NOT_FOUND', 'That record is not available in your workspace.');
      if (existing.version !== version)
        throw new DomainError(
          409,
          'VERSION',
          'This record changed in another tab. Reload before editing it.',
        );
      const review = reviewRows(
        [[sku, existing.artist, existing.title, price, stock]],
        { sku: 0, artist: 1, title: 2, price: 3, stock: 4 },
        [existing],
      );
      if (!review.ready)
        throw new DomainError(
          422,
          'INVALID',
          'Check the price and stock. Use a plain USD amount and a nonnegative whole quantity.',
        );
      if (!review.updated) return { revision: this.revision(owner) };
      const revision = this.revision(owner) + 1;
      this.db
        .prepare('UPDATE catalog SET data=?,version=? WHERE owner=? AND sku=?')
        .run(JSON.stringify(review.rows[0].after), revision, owner, sku);
      this.db.prepare('UPDATE workspaces SET revision=? WHERE owner=?').run(revision, owner);
      return { revision };
    });
  }
}
