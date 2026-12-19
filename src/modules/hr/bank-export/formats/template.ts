import {
  BANK_EXPORT_BANK_IDS,
  type BankExportBankId,
  type BankExportField,
  type BankExportFieldSource,
  type BankExportRenderedFile,
  type BankExportSnapshot,
  type BankExportTemplateProfile,
} from '@/config/hr/bank-export';

import {
  ascii,
  BIC_PATTERN,
  checkCalendar,
  encode,
  fail,
  requireText,
  validateBankExportSnapshot,
  validDate,
} from './validation';

const SOURCES = new Set<BankExportFieldSource>([
  'batchId',
  'paymentDate',
  'debitAccount',
  'debitAccountName',
  'debitBankBic',
  'organisationId',
  'reference',
  'itemCount',
  'totalAmountCents',
  'item.instructionId',
  'item.payrollId',
  'item.employeeName',
  'item.bankBic',
  'item.bankAccount',
  'item.amountCents',
  'item.reference',
  'item.sequence',
]);
const FIELD_KEYS = [
  'source',
  'literal',
  'format',
  'required',
  'maxBytes',
  'characters',
  'width',
  'align',
  'pad',
];
export function object(value: unknown, label: string): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    fail(`${label}: expected a plain JSON object`);
  return value as Record<string, unknown>;
}
export function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  label: string
) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) fail(`${label}: unsupported property ${key}`);
}
function integer(value: unknown, min: number, max: number, label: string) {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  )
    fail(`${label}: expected integer ${min}-${max}`);
}
export function validateApproval(value: unknown) {
  const approval = object(value, 'approval');
  exactKeys(approval, ['approvedBy', 'approvedAt', 'source'], 'approval');
  requireText(approval.approvedBy, 'approval.approvedBy', 140);
  requireText(approval.source, 'approval.source', 1000);
  if (
    typeof approval.approvedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T/.test(approval.approvedAt) ||
    !Number.isFinite(Date.parse(approval.approvedAt))
  )
    fail('approval.approvedAt: expected ISO timestamp');
}
function validateFields(
  raw: unknown,
  label: string,
  kind: 'csv' | 'fixed-width',
  recordLength?: number
): BankExportField[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100)
    fail(`${label}: expected 1-100 fields`);
  let totalWidth = 0;
  raw.forEach((input, index) => {
    const p = `${label}[${index}]`;
    const field = object(input, p);
    exactKeys(field, FIELD_KEYS, p);
    if ('source' in field === 'literal' in field)
      fail(`${p}: exactly one source or literal is required`);
    if (
      'source' in field &&
      !SOURCES.has(field.source as BankExportFieldSource)
    )
      fail(`${p}: unsupported field source`);
    if (
      'literal' in field &&
      (typeof field.literal !== 'string' ||
        field.literal.length > 1000 ||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(field.literal) ||
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
          field.literal
        ))
    )
      fail(`${p}: invalid literal`);
    if (
      field.format !== undefined &&
      !['text', 'cents', 'amount-decimal', 'date-yyyymmdd'].includes(
        field.format as string
      )
    )
      fail(`${p}: unsupported field format`);
    if (field.required !== undefined && typeof field.required !== 'boolean')
      fail(`${p}: required must be boolean`);
    if (field.maxBytes !== undefined)
      integer(field.maxBytes, 1, 4096, `${p}.maxBytes`);
    if (
      field.characters !== undefined &&
      !['ascii-printable', 'alphanumeric', 'digits', 'bic'].includes(
        field.characters as string
      )
    )
      fail(`${p}: unsupported character rule`);
    if (
      field.align !== undefined &&
      !['left', 'right'].includes(field.align as string)
    )
      fail(`${p}: invalid alignment`);
    if (field.pad !== undefined && ![' ', '0'].includes(field.pad as string))
      fail(`${p}: invalid padding`);
    if (kind === 'fixed-width') {
      integer(field.width, 1, 4096, `${p}.width`);
      totalWidth += field.width as number;
    } else if (
      field.width !== undefined ||
      field.pad !== undefined ||
      field.align !== undefined
    )
      fail(`${p}: fixed-width properties cannot be used in CSV`);
  });
  if (kind === 'fixed-width' && totalWidth !== recordLength)
    fail(
      `${label}: widths ${totalWidth} do not match recordLength ${recordLength}`
    );
  return raw as BankExportField[];
}

/** Runtime validation for untrusted saved JSON. No eval, expressions, regex or code. */
export function parseBankExportFormatProfile(
  raw: unknown,
  bankId?: BankExportBankId
): BankExportTemplateProfile {
  if (typeof raw === 'string') {
    if (raw.length > 131072) fail('formatProfile: exceeds 128 KiB');
    try {
      raw = JSON.parse(raw);
    } catch {
      fail('formatProfile: invalid JSON');
    }
  }
  const p = object(raw, 'formatProfile');
  exactKeys(
    p,
    [
      'templateId',
      'specVersion',
      'bankId',
      'companyApproved',
      'approval',
      'format',
    ],
    'formatProfile'
  );
  requireText(p.templateId, 'templateId', 100);
  requireText(p.specVersion, 'specVersion', 100);
  if (
    !BANK_EXPORT_BANK_IDS.includes(p.bankId as BankExportBankId) ||
    (bankId && p.bankId !== bankId)
  )
    fail('formatProfile.bankId: does not match selected bank');
  if (p.companyApproved !== true)
    fail(
      'formatProfile: company approval is required; this is not bank certification'
    );
  validateApproval(p.approval);
  const f = object(p.format, 'format');
  exactKeys(
    f,
    [
      'kind',
      'encoding',
      'lineEnding',
      'bom',
      'finalNewline',
      'fileNamePattern',
      'maxItems',
      'maxFileBytes',
      'delimiter',
      'quote',
      'recordLength',
      'header',
      'itemFields',
      'trailer',
      'allowedWeekdays',
      'holidays',
      'maxFutureCalendarDays',
    ],
    'format'
  );
  if (f.kind !== 'csv' && f.kind !== 'fixed-width')
    fail('format.kind: CSV or fixed-width required');
  if (f.encoding !== 'ascii' && f.encoding !== 'utf-8')
    fail('format.encoding: ASCII or UTF-8 required');
  if (f.lineEnding !== 'CRLF' && f.lineEnding !== 'LF')
    fail('format.lineEnding: CRLF or LF required');
  if (typeof f.bom !== 'boolean' || typeof f.finalNewline !== 'boolean')
    fail('format: bom and finalNewline must be explicit booleans');
  if (f.bom && f.encoding !== 'utf-8') fail('format: BOM requires UTF-8');
  requireText(f.fileNamePattern, 'format.fileNamePattern', 150);
  if (
    /[^A-Za-z0-9_.{}-]/.test(f.fileNamePattern) ||
    f.fileNamePattern.startsWith('.') ||
    /\{[^}]+\}/g.test(
      f.fileNamePattern
        .replaceAll('{batchId}', '')
        .replaceAll('{paymentDate}', '')
        .replaceAll('{reference}', '')
    ) ||
    /[{}]/.test(
      f.fileNamePattern
        .replaceAll('{batchId}', '')
        .replaceAll('{paymentDate}', '')
        .replaceAll('{reference}', '')
    )
  )
    fail('format.fileNamePattern: unsafe filename or unsupported token');
  if (f.maxItems !== undefined)
    integer(f.maxItems, 1, 10000, 'format.maxItems');
  if (f.maxFileBytes !== undefined)
    integer(f.maxFileBytes, 1, 16 * 1024 * 1024, 'format.maxFileBytes');
  if (f.kind === 'csv') {
    if (![',', '%', '|', ';', '\t'].includes(f.delimiter as string))
      fail('format.delimiter: unsupported delimiter');
    if (f.quote !== 'rfc4180' && f.quote !== 'none')
      fail('format.quote: explicit RFC4180 or none required');
    if (f.recordLength !== undefined) fail('CSV cannot have recordLength');
  } else {
    integer(f.recordLength, 1, 65536, 'format.recordLength');
    if (f.delimiter !== undefined || f.quote !== undefined)
      fail('Fixed-width cannot have CSV properties');
  }
  const fields = validateFields(
    f.itemFields,
    'itemFields',
    f.kind,
    f.recordLength as number | undefined
  );
  if (
    !fields.some((x) => x.source === 'item.bankAccount') ||
    !fields.some((x) => x.source === 'item.amountCents')
  )
    fail(
      'itemFields: beneficiary account and payment amount sources are required'
    );
  for (const key of ['header', 'trailer'] as const) {
    if (f[key] !== undefined) {
      const record = validateFields(
        f[key],
        key,
        f.kind,
        f.recordLength as number | undefined
      );
      if (record.some((x) => x.source?.startsWith('item.')))
        fail(`${key}: item sources are not available outside detail records`);
    }
  }
  if (f.allowedWeekdays !== undefined) {
    if (
      !Array.isArray(f.allowedWeekdays) ||
      f.allowedWeekdays.length < 1 ||
      f.allowedWeekdays.length > 7 ||
      new Set(f.allowedWeekdays).size !== f.allowedWeekdays.length
    )
      fail('allowedWeekdays: expected unique weekdays');
    f.allowedWeekdays.forEach((day) => integer(day, 0, 6, 'allowedWeekdays'));
  }
  if (f.holidays !== undefined) {
    if (!Array.isArray(f.holidays) || f.holidays.length > 1000)
      fail('holidays: invalid calendar');
    f.holidays.forEach((day) => validDate(day, 'holidays'));
  }
  if (f.maxFutureCalendarDays !== undefined)
    integer(f.maxFutureCalendarDays, 0, 366, 'maxFutureCalendarDays');
  // Round-trip to detach mutable caller-owned objects and preserve JSON-only contract.
  return JSON.parse(JSON.stringify(p)) as BankExportTemplateProfile;
}

export function renderTemplate(
  snapshot: BankExportSnapshot,
  profile: BankExportTemplateProfile,
  asOfDate: string
): BankExportRenderedFile {
  const totals = validateBankExportSnapshot(snapshot);
  const f = profile.format;
  if (f.maxItems !== undefined && totals.itemCount > f.maxItems)
    fail('items: exceeds this template limit');
  checkCalendar(
    snapshot.paymentDate,
    asOfDate,
    f.allowedWeekdays,
    f.holidays,
    f.maxFutureCalendarDays
  );
  const encoder = new TextEncoder();
  const root: Record<string, string | number | undefined> = {
    ...totals,
    batchId: snapshot.batchId,
    paymentDate: snapshot.paymentDate,
    debitAccount: snapshot.debitAccount,
    debitAccountName: snapshot.debitAccountName,
    debitBankBic: snapshot.debitBankBic,
    organisationId: snapshot.organisationId,
    reference: snapshot.reference,
  };
  function fieldValue(field: BankExportField, itemIndex?: number) {
    let value: string | number | undefined;
    if (field.literal !== undefined) value = field.literal;
    else if (field.source?.startsWith('item.')) {
      if (itemIndex === undefined) fail('Item source outside detail record');
      const item = snapshot.items[itemIndex];
      const source = field.source.slice(5);
      value =
        source === 'sequence'
          ? itemIndex + 1
          : item[source as keyof typeof item];
    } else value = root[field.source!];
    if (value === undefined || value === '') {
      if (field.required !== false)
        fail(`${field.source ?? 'literal'}: missing required value`);
      value = '';
    }
    const format = field.format ?? 'text';
    let text: string;
    if (format === 'cents' || format === 'amount-decimal') {
      if (!Number.isSafeInteger(value) || (value as number) < 0)
        fail(`${field.source}: exact non-negative integer required`);
      const n = BigInt(value);
      text =
        format === 'cents'
          ? n.toString()
          : `${n / 100n}.${(n % 100n).toString().padStart(2, '0')}`;
    } else if (format === 'date-yyyymmdd') {
      validDate(value, `${field.source}`);
      text = value.replaceAll('-', '');
    } else text = String(value);
    if (/[\x00-\x1f\x7f]/.test(text))
      fail(`${field.source}: control characters are prohibited`);
    if (f.encoding === 'ascii' || field.characters === 'ascii-printable')
      ascii(text, `${field.source ?? 'literal'}`);
    if (field.characters === 'digits' && text && !/^\d+$/.test(text))
      fail(`${field.source}: digits required`);
    if (
      field.characters === 'alphanumeric' &&
      text &&
      !/^[A-Za-z0-9]+$/.test(text)
    )
      fail(`${field.source}: alphanumeric required`);
    if (field.characters === 'bic' && text && !BIC_PATTERN.test(text))
      fail(`${field.source}: invalid BIC`);
    const byteLength = encoder.encode(text).length;
    if (field.maxBytes !== undefined && byteLength > field.maxBytes)
      fail(`${field.source}: exceeds maximum byte length`);
    if (f.kind === 'fixed-width') {
      const remaining = field.width! - byteLength;
      if (remaining < 0) fail(`${field.source}: exceeds fixed field width`);
      return field.align === 'right'
        ? (field.pad ?? ' ').repeat(remaining) + text
        : text + (field.pad ?? ' ').repeat(remaining);
    }
    // Reject spreadsheet formula-like supplied text instead of changing bank data.
    if (field.source && /^[=+@]|^-[A-Za-z0-9(]/.test(text))
      fail(`${field.source}: formula-like CSV value requires review`);
    if (f.quote === 'none') {
      if (text.includes(f.delimiter!) || text.includes('"'))
        fail(
          `${field.source}: value cannot be represented without CSV quoting`
        );
      return text;
    }
    return text.includes(f.delimiter!) || text.includes('"')
      ? `"${text.replaceAll('"', '""')}"`
      : text;
  }
  const lines: string[] = [];
  let outputBytes = f.bom ? 3 : 0;
  const lineEndingBytes = f.lineEnding === 'CRLF' ? 2 : 1;
  function record(fields: BankExportField[], itemIndex?: number) {
    const line = fields
      .map((field) => fieldValue(field, itemIndex))
      .join(f.kind === 'csv' ? f.delimiter! : '');
    if (
      f.kind === 'fixed-width' &&
      encoder.encode(line).length !== f.recordLength
    )
      fail('Record byte length mismatch');
    outputBytes +=
      encoder.encode(line).length + (lines.length > 0 ? lineEndingBytes : 0);
    if (
      outputBytes + (f.finalNewline ? lineEndingBytes : 0) >
      (f.maxFileBytes ?? 16 * 1024 * 1024)
    )
      fail('Output exceeds configured or application file-size limit');
    lines.push(line);
  }
  if (f.header) record(f.header);
  snapshot.items.forEach((_, i) => record(f.itemFields, i));
  if (f.trailer) record(f.trailer);
  const lineEnding = f.lineEnding === 'CRLF' ? '\r\n' : '\n';
  const fileName = f.fileNamePattern
    .replaceAll('{batchId}', snapshot.batchId)
    .replaceAll('{paymentDate}', snapshot.paymentDate.replaceAll('-', ''))
    .replaceAll('{reference}', snapshot.reference);
  if (
    !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,149}$/.test(fileName) ||
    fileName.includes('..')
  )
    fail('Filename tokens contain unsafe characters');
  return {
    fileName,
    content: encode(
      lines.join(lineEnding) + (f.finalNewline ? lineEnding : ''),
      f.encoding,
      f.bom
    ),
    mimeType: f.kind === 'csv' ? 'text/csv' : 'text/plain',
    formatId: profile.templateId,
    formatVersion: profile.specVersion,
    recordCount: totals.itemCount,
    totalAmountCents: totals.totalAmountCents,
    warnings: [
      'Company-approved template; bank acceptance depends on the recorded specification and channel. Export does not submit or pay.',
    ],
  };
}
