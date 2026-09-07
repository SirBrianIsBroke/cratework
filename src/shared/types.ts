export const fields = ['sku', 'artist', 'title', 'price', 'stock'] as const;
export type Field = (typeof fields)[number];
export type Mapping = Record<Field, number | null>;
export type RecordData = {
  sku: string;
  artist: string;
  title: string;
  price: number;
  stock: number;
};
export type CatalogRecord = RecordData & { version: number };
export type Issue = { field: Field; message: string };
export type ReviewRow = {
  number: number;
  values: Record<Field, string>;
  action: 'add' | 'update' | 'unchanged' | 'invalid';
  issues: Issue[];
  before: CatalogRecord | null;
  after: RecordData | null;
  changed: Field[];
};
export type Review = {
  rows: ReviewRow[];
  missing: Field[];
  added: number;
  updated: number;
  unchanged: number;
  invalid: number;
  ready: boolean;
};
export type Receipt = {
  id: string;
  batchId: string;
  at: number;
  revision: number;
  added: number;
  updated: number;
  unchanged: number;
};
export type BatchSummary = {
  id: string;
  name: string;
  at: number;
  status: 'staged' | 'applied' | 'undone';
  count: number;
};
export type Batch = BatchSummary & {
  hash: string;
  headers: string[];
  mapping: Mapping;
  version: number;
  baseRevision: number;
  previewToken: string;
  review: Review;
  receipt: Receipt | null;
  undoneAt: number | null;
};
export type Workspace = {
  revision: number;
  catalog: CatalogRecord[];
  batches: BatchSummary[];
  batch: Batch | null;
};
