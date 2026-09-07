import { describe, expect, it } from 'vitest';
import { inferMapping, readCsv, reviewRows, validateMapping, MAX_BYTES } from '../src/server/csv';
import { cleanCsv, messyCsv } from '../src/shared/fixtures';
const mapping = { sku: 0, artist: 1, title: 2, price: 3, stock: 4 };
describe('CSV boundary', () => {
  it('handles BOM, CRLF, quoted commas, escaped quotes, and blank lines', () => {
    const parsed = readCsv(
      Buffer.from(
        '\uFEFFSKU,Artist,Title,Price,Stock\r\n\r\nAA-1,Some Band,"A ""Quiet"" Night, Again",19.95,2\r\n',
      ),
    );
    expect(parsed.headers[0]).toBe('SKU');
    expect(parsed.rows).toEqual([['AA-1', 'Some Band', 'A "Quiet" Night, Again', '19.95', '2']]);
  });
  it('rejects malformed records, malformed quotes, binary input, and invalid UTF-8', () => {
    for (const input of [
      Buffer.from('A,B\n1,2,3'),
      Buffer.from('A,B\n"unclosed,2'),
      Buffer.from('A\n\0'),
      Buffer.from([0xff, 0xfe, 0xff]),
    ])
      expect(() => readCsv(input)).toThrow('valid UTF-8');
  });
  it('rejects ambiguous headers and empty deliveries', () => {
    expect(() => readCsv(Buffer.from('SKU,sku\na,b'))).toThrow('unique');
    expect(() => readCsv(Buffer.from('SKU,\na,b'))).toThrow('nonempty');
    expect(() => readCsv(Buffer.from('SKU,Title\n'))).toThrow('1–500');
  });
  it('bounds bytes, data rows, and individual records', () => {
    expect(() => readCsv(Buffer.alloc(MAX_BYTES + 1))).toThrow('256 KB');
    expect(() => readCsv(Buffer.from('SKU\n' + Array(501).fill('AA-1').join('\n')))).toThrow(
      '1–500',
    );
    expect(() => readCsv(Buffer.from('SKU\n' + 'x'.repeat(13000)))).toThrow('valid UTF-8');
  });
  it('maps known aliases without guessing unfamiliar headers', () => {
    expect(inferMapping(readCsv(Buffer.from(cleanCsv)).headers)).toEqual(mapping);
    expect(inferMapping(['unexpected']).sku).toBeNull();
    expect(() => validateMapping({ ...mapping, stock: 0 }, ['a', 'b', 'c', 'd', 'e'])).toThrow(
      'only once',
    );
    expect(() => validateMapping({ ...mapping, stock: 19 }, ['a', 'b', 'c', 'd', 'e'])).toThrow(
      'only once',
    );
  });
  it('uses exact cents and rejects coerced numbers or fractional stock', () => {
    const review = reviewRows(
      [
        ['AA-1', 'A', 'B', '0.10', '2'],
        ['AA-2', 'A', 'B', '99.99', '0'],
        ['AA-3', 'A', 'B', '19.999', '2.5'],
        ['AA-4', 'A', 'B', '1e2', '4'],
      ],
      mapping,
      [],
    );
    expect(review.rows[0].after?.price).toBe(10);
    expect(review.rows[1].after?.price).toBe(9999);
    expect(review.invalid).toBe(2);
    expect(review.rows[2].issues.map((i) => i.field)).toEqual(['price', 'stock']);
  });
  it('marks every duplicate, including differently cased SKUs', () => {
    const review = reviewRows(readCsv(Buffer.from(messyCsv)).rows, mapping, []);
    expect(
      review.rows
        .filter((r) => r.values.sku === 'QR-005')
        .every((r) => r.issues.some((i) => i.message.includes('Duplicate'))),
    ).toBe(true);
    expect(review.invalid).toBe(5);
    expect(review.ready).toBe(false);
  });
  it('requires all fields and retains text as text, never an executable expression', () => {
    const review = reviewRows(
      [['AA-1', '<script>alert(1)</script>', '=SUM(1)', '22.00', '1']],
      mapping,
      [],
    );
    expect(review.rows[0].after?.title).toBe('=SUM(1)');
    expect(
      reviewRows([['AA-1', 'A', 'B', '22.00', '1']], { ...mapping, price: null }, []).missing,
    ).toEqual(['price']);
  });
});
