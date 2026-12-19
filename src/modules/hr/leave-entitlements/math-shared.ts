import type {
  EntitlementCarryRule,
  EntitlementExpiry,
  EntitlementUnit,
} from '@/config/hr/leave-entitlements';

import {
  ENTITLEMENT_MATH_LIMITS as LIMITS,
  type EntitlementMathCode,
  type EntitlementMathCycle,
  type EntitlementMathLot,
} from './kernel-contract';

export class EntitlementMathError extends RangeError {
  constructor(public readonly code: EntitlementMathCode) {
    super(code);
    this.name = 'EntitlementMathError';
  }
}
export function fail(
  code: EntitlementMathCode = 'entitlement_invalid_input'
): never {
  throw new EntitlementMathError(code);
}
export function integer(
  value: number,
  min = 0,
  max: number = LIMITS.maxQuantityTicks
): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail();
  return value;
}
export function total(values: readonly number[]): number {
  let result = 0;
  for (const value of values) {
    integer(value);
    result += value;
    if (!Number.isSafeInteger(result) || result > LIMITS.maxQuantityTicks)
      fail('entitlement_capacity');
  }
  return result;
}
export function entitlementTicksPerUnit(unit: EntitlementUnit): 1 | 2 {
  if (unit === 'minute') return 1;
  if (unit === 'day') return 2;
  return fail('entitlement_unit_mismatch');
}
export function day(value: string): number {
  if (
    typeof value !== 'string' ||
    !/^(20\d{2}|21\d{2})-\d{2}-\d{2}$/.test(value)
  )
    fail();
  const time = Date.parse(`${value}T00:00:00.000Z`);
  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  )
    fail();
  return time / 86400000;
}
export function date(year: number, month: number, dateOfMonth: number): string {
  const result = new Date(Date.UTC(year, month - 1, dateOfMonth))
    .toISOString()
    .slice(0, 10);
  day(result);
  return result;
}
export function entitlementExpiryOn(
  validFrom: string,
  expiry: EntitlementExpiry
): string | null {
  day(validFrom);
  if (!expiry || typeof expiry !== 'object') return fail();
  if (expiry.kind === 'none') return null;
  const [year, month, startDay] = validFrom.split('-').map(Number);
  if (expiry.kind === 'calendar_year_end') return `${year}-12-31`;
  if (expiry.kind !== 'months_after_grant') return fail();
  integer(expiry.months, 1, 120);
  // Inclusive validity: same position in the target month minus one day,
  // with the resulting day clamped to that month's last day.
  const target = new Date(Date.UTC(year, month - 1 + expiry.months, 1));
  const ty = target.getUTCFullYear(),
    tm = target.getUTCMonth();
  if (startDay === 1) return date(ty, tm + 1, 0);
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return date(ty, tm + 1, Math.min(startDay - 1, last));
}
export function carryRule(rule: EntitlementCarryRule): void {
  if (!rule || typeof rule.enabled !== 'boolean') fail();
  integer(rule.ratioBasisPoints, 0, 10000);
  if (rule.capTicks !== null) integer(rule.capTicks);
  integer(rule.validMonths, 1, 120);
  integer(rule.maxGenerations, 0, 20);
}
export function cycles(
  input: EntitlementMathCycle[]
): Map<number, EntitlementMathCycle> {
  if (!Array.isArray(input) || input.length > 200) fail('entitlement_capacity');
  const result = new Map<number, EntitlementMathCycle>();
  for (const row of input) {
    integer(row.year, 2000, 2199);
    if (result.has(row.year) || !['open', 'settled'].includes(row.status))
      fail();
    carryRule(row.rule);
    result.set(row.year, row);
  }
  return result;
}
export function lots(
  input: EntitlementMathLot[],
  unit: EntitlementUnit
): Map<string, { lot: EntitlementMathLot; available: number }> {
  entitlementTicksPerUnit(unit);
  if (!Array.isArray(input) || input.length > LIMITS.maxLots)
    fail('entitlement_capacity');
  const result = new Map<
    string,
    { lot: EntitlementMathLot; available: number }
  >();
  for (const row of input) {
    if (
      typeof row.key !== 'string' ||
      !row.key ||
      row.key.length > 300 ||
      result.has(row.key)
    )
      fail();
    if (row.unit !== unit) fail('entitlement_unit_mismatch');
    day(row.validFrom);
    if (row.expiresOn !== null && day(row.expiresOn) < day(row.validFrom))
      fail();
    integer(row.grantedTicks, 1);
    integer(row.carryGeneration, 0, 20);
    if (!['active', 'reversed'].includes(row.status)) fail();
    const unavailable = total([
      row.reservedTicks,
      row.usedTicks,
      row.expiredTicks,
      row.revokedTicks,
      row.transferredOutTicks,
    ]);
    if (unavailable > row.grantedTicks) fail();
    const available = row.grantedTicks - unavailable;
    if (row.status === 'reversed' && row.revokedTicks !== row.grantedTicks)
      fail();
    result.set(row.key, { lot: row, available });
  }
  return result;
}
export function compareLots(
  a: EntitlementMathLot,
  b: EntitlementMathLot
): number {
  const aExpiry = a.expiresOn ?? '9999-12-31',
    bExpiry = b.expiresOn ?? '9999-12-31';
  return aExpiry < bExpiry
    ? -1
    : aExpiry > bExpiry
      ? 1
      : a.validFrom < b.validFrom
        ? -1
        : a.validFrom > b.validFrom
          ? 1
          : a.key < b.key
            ? -1
            : a.key > b.key
              ? 1
              : 0;
}
