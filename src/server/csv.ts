import { parse } from 'csv-parse/sync';
import {
  fields,
  type Mapping,
  type Review,
  type ReviewRow,
  type CatalogRecord,
  type RecordData,
} from '../shared/types.js';

export class DomainError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export const MAX_BYTES = 256 * 1024;
export const hasControlCharacters = (value: string) =>
  [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
export function readCsv(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > MAX_BYTES)
    throw new DomainError(413, 'SIZE', 'Use a nonempty CSV of 256 KB or less.');
  let rows: string[][];
  try {
    const csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (csv.includes('\0')) throw new Error('Binary input');
    rows = parse(csv, { bom: true, trim: true, skip_empty_lines: true, max_record_size: 12000 });
  } catch {
    throw new DomainError(
      400,
      'CSV',
      'This is not a valid UTF-8, comma-separated CSV. Check its quotes and column counts.',
    );
  }
  const headers = rows.shift() ?? [];
  if (
    !headers.length ||
    headers.length > 20 ||
    headers.some((h) => !h || h.length > 80) ||
    new Set(headers.map((h) => h.toLowerCase())).size !== headers.length
  ) {
    throw new DomainError(
      400,
      'HEADERS',
      'Use 1–20 unique, nonempty column names, each no longer than 80 characters.',
    );
  }
  if (!rows.length || rows.length > 500)
    throw new DomainError(400, 'ROWS', 'Each delivery needs 1–500 data rows.');
  return { headers, rows };
}
export function inferMapping(headers: string[]): Mapping {
  const aliases = {
    sku: ['sku', 'itemcode', 'catalognumber'],
    artist: ['artist', 'performer'],
    title: ['title', 'release', 'album'],
    price: ['price', 'unitprice', 'priceusd'],
    stock: ['stock', 'qty', 'quantity', 'onhand'],
  };
  return Object.fromEntries(
    fields.map((field) => {
      const index = headers.findIndex((h) =>
        aliases[field].includes(h.toLowerCase().replace(/[^a-z]/g, '')),
      );
      return [field, index < 0 ? null : index];
    }),
  ) as Mapping;
}
export function validateMapping(mapping: Mapping, headers: string[]) {
  const indexes = fields.map((f) => mapping[f]).filter((v): v is number => v !== null);
  if (
    indexes.some((v) => !Number.isInteger(v) || v < 0 || v >= headers.length) ||
    new Set(indexes).size !== indexes.length
  ) {
    throw new DomainError(
      400,
      'MAPPING',
      'Map each source column only once, using columns from this file.',
    );
  }
}
export function reviewRows(rows: string[][], mapping: Mapping, catalog: CatalogRecord[]): Review {
  const existing = new Map(catalog.map((record) => [record.sku, record]));
  const counts = new Map<string, number>();
  const missing = fields.filter((f) => mapping[f] === null);
  const values = rows.map(
    (row) =>
      Object.fromEntries(
        fields.map((f) => [f, mapping[f] === null ? '' : (row[mapping[f]!] ?? '').trim()]),
      ) as Record<(typeof fields)[number], string>,
  );
  for (const row of values) {
    const sku = row.sku.toUpperCase();
    counts.set(sku, (counts.get(sku) ?? 0) + 1);
  }
  const reviewed: ReviewRow[] = values.map((value, i) => {
    const issues: ReviewRow['issues'] = [];
    const sku = value.sku.toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(sku))
      issues.push({ field: 'sku', message: 'SKU needs 2–24 letters, numbers, or hyphens.' });
    if (sku && counts.get(sku)! > 1)
      issues.push({ field: 'sku', message: 'Duplicate SKU in this delivery. Neither row wins.' });
    for (const field of ['artist', 'title'] as const)
      if (!value[field] || value[field].length > 80 || hasControlCharacters(value[field]))
        issues.push({ field, message: 'Use 1–80 printable characters.' });
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(value.price))
      issues.push({
        field: 'price',
        message: 'Use a USD amount from 0 to 9999.99, with no currency symbol.',
      });
    if (!/^\d{1,4}$/.test(value.stock))
      issues.push({ field: 'stock', message: 'Stock must be a whole number from 0 to 9999.' });
    const before = existing.get(sku) ?? null;
    const parts = value.price.split('.');
    const after: RecordData | null = issues.length
      ? null
      : {
          sku,
          artist: value.artist,
          title: value.title,
          price: Number(parts[0]) * 100 + Number((parts[1] ?? '').padEnd(2, '0')),
          stock: Number(value.stock),
        };
    const changed = after && before ? fields.filter((f) => before[f] !== after[f]) : [];
    return {
      number: i + 2,
      values: { ...value, sku },
      issues,
      before,
      after,
      changed,
      action: !after ? 'invalid' : !before ? 'add' : changed.length ? 'update' : 'unchanged',
    };
  });
  const count = (action: ReviewRow['action']) => reviewed.filter((r) => r.action === action).length;
  return {
    rows: reviewed,
    missing,
    added: count('add'),
    updated: count('update'),
    unchanged: count('unchanged'),
    invalid: count('invalid'),
    ready: !missing.length && !count('invalid'),
  };
}
