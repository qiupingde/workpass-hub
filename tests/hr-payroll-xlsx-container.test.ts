import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';

import { readPayrollXlsxParts as read } from '../src/modules/hr/payroll-import/xlsx-container';

const workbook = (extra: Record<string, Uint8Array> = {}) =>
  zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'xl/workbook.xml': strToU8('<workbook/>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet/>'),
    ...extra,
  });
test('extracts bounded workbook parts from an actual ZIP without disk writes', () => {
  const parts = read(workbook());
  assert.equal(
    new TextDecoder().decode(parts.get('xl/workbook.xml')),
    '<workbook/>'
  );
  assert.equal(parts.size, 3);
});
test('rejects non-ZIP, truncated data and workbooks missing essential parts', () => {
  const x = workbook();
  assert.throws(() => read(new Uint8Array([1, 2, 3])));
  assert.throws(() => read(x.subarray(0, x.length - 5)));
  assert.throws(() => read(zipSync({ 'xl/workbook.xml': strToU8('x') })));
});
test('rejects traversal, oversized entries and invalid CRC', () => {
  assert.throws(() => read(workbook({ '../secret': strToU8('x') })));
  assert.throws(() =>
    read(workbook({ 'xl/large.xml': new Uint8Array(2_000_001) }))
  );
  const x = workbook();
  const dv = new DataView(x.buffer, x.byteOffset, x.byteLength);
  let pos = x.length - 22;
  while (pos >= 0 && dv.getUint32(pos, true) !== 0x06054b50) pos--;
  const cd = dv.getUint32(pos + 16, true);
  dv.setUint32(cd + 16, dv.getUint32(cd + 16, true) ^ 1, true);
  assert.throws(() => read(x));
});
test('rejects repeated central directory entry names', () => {
  const x = workbook({
    'xl/foo1.xml': strToU8('one'),
    'xl/foo2.xml': strToU8('two'),
  });
  const enc = new TextEncoder(),
    from = enc.encode('xl/foo2.xml'),
    to = enc.encode('xl/foo1.xml');
  for (let i = 0; i <= x.length - from.length; i++) {
    if (from.every((v, j) => x[i + j] === v)) {
      x.set(to, i);
      i += from.length - 1;
    }
  }
  assert.throws(() => read(x));
});

test('reads a real synthetic XLSX created by openpyxl; XML stays untrusted', () => {
  const parts = read(
    readFileSync('tests/fixtures/payroll-import-synthetic.xlsx')
  );
  const sheet = new TextDecoder().decode(parts.get('xl/worksheets/sheet1.xml'));
  assert.match(sheet, /00123/);
  assert.match(sheet, /<f>1\+1<\/f>/);
});

test('rejects unsupported encryption flags and claimed size smaller than the actual expansion', () => {
  const encrypted = workbook();
  const ev = new DataView(
    encrypted.buffer,
    encrypted.byteOffset,
    encrypted.byteLength
  );
  const eocd = encrypted.length - 22;
  const cd = ev.getUint32(eocd + 16, true);
  ev.setUint16(cd + 8, ev.getUint16(cd + 8, true) | 0x2000, true);
  assert.throws(() => read(encrypted));
  const expanded = workbook({ 'xl/large.xml': new Uint8Array(500_000) });
  const v = new DataView(
    expanded.buffer,
    expanded.byteOffset,
    expanded.byteLength
  );
  const end = expanded.length - 22;
  let p = v.getUint32(end + 16, true);
  const decode = new TextDecoder();
  while (p < end) {
    const n = v.getUint16(p + 28, true),
      extra = v.getUint16(p + 30, true),
      comment = v.getUint16(p + 32, true);
    if (
      decode.decode(expanded.subarray(p + 46, p + 46 + n)) === 'xl/large.xml'
    ) {
      const local = v.getUint32(p + 42, true);
      v.setUint32(p + 24, 10, true);
      v.setUint32(local + 22, 10, true);
      break;
    }
    p += 46 + n + extra + comment;
  }
  assert.throws(() => read(expanded));
});

test('rejects too many entries and excessive aggregate expansion', () => {
  const many: Record<string, Uint8Array> = {};
  for (let i = 0; i < 151; i++) many[`xl/items/item${i}.xml`] = strToU8('x');
  assert.throws(() => read(workbook(many)));
  const large: Record<string, Uint8Array> = {};
  for (let i = 0; i < 5; i++)
    large[`xl/parts/part${i}.xml`] = new Uint8Array(1_700_000);
  assert.throws(() => read(workbook(large)));
});

test('streams a part larger than a compressed chunk without changing bytes', () => {
  let state = 123456789;
  const data = new Uint8Array(100_000);
  for (let i = 0; i < data.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[i] = state >>> 24;
  }
  const parts = read(workbook({ 'xl/worksheets/sheet2.xml': data }));
  assert.deepEqual(parts.get('xl/worksheets/sheet2.xml'), data);
});
