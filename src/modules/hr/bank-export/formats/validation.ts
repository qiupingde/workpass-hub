import type { BankExportSnapshot } from '@/config/hr/bank-export';

export class BankExportValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super(errors.join('; '));
    this.name = 'BankExportValidationError';
  }
}
export function fail(message: string): never {
  throw new BankExportValidationError([message]);
}
export function requireText(
  value: unknown,
  field: string,
  max = 500
): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
  ) {
    fail(
      `${field}: required text, no control characters, maximum ${max} characters`
    );
  }
  if (
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
      value
    )
  )
    fail(`${field}: malformed Unicode cannot be encoded without data loss`);
  if (value !== value.trim())
    fail(
      `${field}: leading/trailing whitespace must be reviewed, not silently removed`
    );
}
export function validDate(
  value: unknown,
  field: string
): asserts value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    fail(`${field}: expected YYYY-MM-DD`);
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value ||
    value < '2000-01-01'
  ) {
    fail(`${field}: invalid calendar date`);
  }
}
export function singaporeDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}-${parts.find((p) => p.type === 'day')!.value}`;
}
export const BIC_PATTERN = /^[A-Z]{4}SG[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/;
export function validateBankExportSnapshot(snapshot: BankExportSnapshot): {
  totalAmountCents: number;
  itemCount: number;
} {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
    fail('snapshot: required object');
  requireText(snapshot.batchId, 'batchId', 100);
  requireText(snapshot.reference, 'reference', 140);
  validDate(snapshot.paymentDate, 'paymentDate');
  if (
    typeof snapshot.debitAccount !== 'string' ||
    !/^\d{1,34}$/.test(snapshot.debitAccount)
  )
    fail('debitAccount: expected 1-34 digits as text');
  for (const key of ['debitAccountName', 'organisationId'] as const)
    if (snapshot[key] !== undefined) requireText(snapshot[key], key, 140);
  if (
    snapshot.debitBankBic !== undefined &&
    !BIC_PATTERN.test(snapshot.debitBankBic)
  )
    fail('debitBankBic: expected uppercase Singapore BIC');
  if (
    !Array.isArray(snapshot.items) ||
    snapshot.items.length < 1 ||
    snapshot.items.length > 10000
  )
    fail('items: expected 1-10000 payment instructions');
  const ids = new Set<string>();
  let totalAmountCents = 0;
  snapshot.items.forEach((item, index) => {
    const p = `items[${index}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item))
      fail(`${p}: invalid instruction`);
    for (const key of [
      'instructionId',
      'payrollId',
      'employeeName',
      'reference',
    ] as const)
      requireText(item[key], `${p}.${key}`, key === 'employeeName' ? 140 : 140);
    if (ids.has(item.instructionId))
      fail(`${p}.instructionId: duplicate instruction`);
    ids.add(item.instructionId);
    if (typeof item.bankBic !== 'string' || !BIC_PATTERN.test(item.bankBic))
      fail(`${p}.bankBic: expected uppercase Singapore BIC`);
    if (
      typeof item.bankAccount !== 'string' ||
      !/^\d{1,34}$/.test(item.bankAccount)
    )
      fail(
        `${p}.bankAccount: expected 1-34 digits as text; leading zeroes are retained`
      );
    if (!Number.isSafeInteger(item.amountCents) || item.amountCents <= 0)
      fail(`${p}.amountCents: positive safe integer cents required`);
    totalAmountCents += item.amountCents;
    if (!Number.isSafeInteger(totalAmountCents))
      fail('totalAmountCents: exceeds exact integer range');
  });
  return { totalAmountCents, itemCount: snapshot.items.length };
}
export function ascii(value: string, field: string) {
  if (!/^[\x20-\x7e]*$/.test(value))
    fail(
      `${field}: only printable ASCII is supported; text will not be transliterated`
    );
}
export function encode(
  value: string,
  encoding: 'ascii' | 'utf-8',
  bom: boolean
): Uint8Array {
  if (encoding === 'ascii') {
    if (bom) fail('ASCII format cannot contain a BOM');
    if (!/^[\x09\x0a\x0d\x20-\x7e]*$/.test(value))
      fail('Output contains characters outside ASCII');
  }
  return new TextEncoder().encode((bom ? '\uFEFF' : '') + value);
}
export function checkCalendar(
  date: string,
  asOfDate: string,
  weekdays?: number[],
  holidays?: string[],
  maxFutureDays?: number
) {
  validDate(asOfDate, 'asOfDate');
  if (date < asOfDate) fail('paymentDate: cannot precede asOfDate');
  if (weekdays && !weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()))
    fail('paymentDate: not an allowed banking weekday');
  if (holidays?.includes(date))
    fail('paymentDate: is a configured bank holiday');
  if (
    maxFutureDays !== undefined &&
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${asOfDate}T00:00:00Z`)) /
      86400000 >
      maxFutureDays
  )
    fail('paymentDate: exceeds configured future-date window');
}
