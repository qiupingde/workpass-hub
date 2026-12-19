import { Inflate } from 'fflate';

/** Restricted, in-memory ZIP reader for a future XLSX import. This does not
 * validate spreadsheet XML, formulas, cell types, relationships or payroll.
 * It is deliberately not exposed through an API or a file-upload UI. */
const MAX_ARCHIVE = 2_000_000;
const MAX_ENTRIES = 150;
const MAX_PART = 2_000_000;
const MAX_TOTAL = 8_000_000;
const invalid = (): never => {
  throw new Error('Invalid or unsupported XLSX container.');
};
const u16 = (v: DataView, at: number) => v.getUint16(at, true);
const u32 = (v: DataView, at: number) => v.getUint32(at, true);

function checksum(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function entryName(bytes: Uint8Array): string {
  let name: string;
  try {
    name = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return invalid();
  }
  if (
    !name ||
    name.length > 240 ||
    !/^[A-Za-z0-9_./\-\[\]]+$/.test(name) ||
    name.startsWith('/') ||
    name.includes('//') ||
    name.split('/').some((x) => x === '..' || x === '.')
  )
    return invalid();
  return name;
}
type Entry = {
  name: string;
  flags: number;
  method: number;
  crc: number;
  packed: number;
  size: number;
  offset: number;
};

export function readPayrollXlsxParts(
  bytes: Uint8Array
): Map<string, Uint8Array> {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length < 22 ||
    bytes.length > MAX_ARCHIVE
  )
    return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (
    let i = bytes.length - 22;
    i >= Math.max(0, bytes.length - 65_557);
    i--
  ) {
    if (
      u32(view, i) === 0x06054b50 &&
      i + 22 + u16(view, i + 20) === bytes.length
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0 || u16(view, eocd + 4) !== 0 || u16(view, eocd + 6) !== 0)
    return invalid();
  const count = u16(view, eocd + 10),
    cdSize = u32(view, eocd + 12),
    cdStart = u32(view, eocd + 16);
  if (
    !count ||
    count > MAX_ENTRIES ||
    u16(view, eocd + 8) !== count ||
    cdStart + cdSize !== eocd
  )
    return invalid();
  const entries: Entry[] = [];
  const names = new Set<string>();
  let total = 0,
    pos = cdStart;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > eocd || u32(view, pos) !== 0x02014b50) return invalid();
    const flags = u16(view, pos + 8),
      method = u16(view, pos + 10),
      crc = u32(view, pos + 16),
      packed = u32(view, pos + 20),
      size = u32(view, pos + 24);
    const n = u16(view, pos + 28),
      extra = u16(view, pos + 30),
      comment = u16(view, pos + 32),
      disk = u16(view, pos + 34),
      offset = u32(view, pos + 42);
    const end = pos + 46 + n + extra + comment;
    if (
      end > eocd ||
      disk !== 0 ||
      (flags & ~0x080e) !== 0 ||
      (method !== 0 && method !== 8) ||
      size > MAX_PART ||
      packed > MAX_ARCHIVE ||
      (total += size) > MAX_TOTAL
    )
      return invalid();
    const name = entryName(bytes.subarray(pos + 46, pos + 46 + n));
    if (names.has(name)) return invalid();
    names.add(name);
    entries.push({ name, flags, method, crc, packed, size, offset });
    pos = end;
  }
  if (
    pos !== eocd ||
    !names.has('[Content_Types].xml') ||
    !names.has('xl/workbook.xml')
  )
    return invalid();
  const spans: Array<[number, number]> = [];
  const output = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const at = entry.offset;
    if (at + 30 > cdStart || u32(view, at) !== 0x04034b50) return invalid();
    const n = u16(view, at + 26),
      extra = u16(view, at + 28),
      start = at + 30 + n + extra,
      end = start + entry.packed;
    if (
      end > cdStart ||
      entryName(bytes.subarray(at + 30, at + 30 + n)) !== entry.name ||
      u16(view, at + 6) !== entry.flags ||
      u16(view, at + 8) !== entry.method
    )
      return invalid();
    if (
      !(entry.flags & 8) &&
      (u32(view, at + 14) !== entry.crc ||
        u32(view, at + 18) !== entry.packed ||
        u32(view, at + 22) !== entry.size)
    )
      return invalid();
    if (spans.some(([a, b]) => at < b && end > a)) return invalid();
    spans.push([at, end]);
    const chunks: Uint8Array[] = [];
    let length = 0,
      completed = false;
    const append = (part: Uint8Array, final: boolean) => {
      length += part.length;
      if (length > entry.size || length > MAX_PART) return invalid();
      chunks.push(part);
      if (final) completed = true;
    };
    if (entry.method === 0) append(bytes.subarray(start, end), true);
    else {
      const inflate = new Inflate(append);
      if (start === end) inflate.push(new Uint8Array(), true);
      for (let p = start; p < end; p += 1024)
        inflate.push(
          bytes.subarray(p, Math.min(p + 1024, end)),
          p + 1024 >= end
        );
    }
    if (!completed || length !== entry.size) return invalid();
    const data = new Uint8Array(length);
    let cursor = 0;
    for (const chunk of chunks) {
      data.set(chunk, cursor);
      cursor += chunk.length;
    }
    if (checksum(data) !== entry.crc) return invalid();
    output.set(entry.name, data);
  }
  return output;
}
