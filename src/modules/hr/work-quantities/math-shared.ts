import type {
  WorkQuantityBuckets,
  WorkQuantityFraction,
  WorkQuantityPeriod,
  WorkQuantityPolicy,
} from '@/config/hr/work-quantities';

export const QUANTITY_BUCKETS = [
  'normal',
  'early_ot',
  'late_ot',
  'rest_day',
  'public_holiday',
] as const;
export const DAY_MS = 86_400_000;
export function dateEpoch(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000'))
    throw new RangeError('Invalid quantity date');
  const epoch = Date.parse(value + 'T00:00:00.000Z');
  if (
    !Number.isFinite(epoch) ||
    new Date(epoch).toISOString().slice(0, 10) !== value
  )
    throw new RangeError('Invalid quantity date');
  return epoch;
}
export function periodDays(period: WorkQuantityPeriod): string[] {
  const start = dateEpoch(period.startOn),
    end = dateEpoch(period.endOn),
    length = (end - start) / DAY_MS + 1;
  if (length < 1 || length > 31)
    throw new RangeError('Quantity period must contain 1 to 31 days');
  return Array.from({ length }, (_, i) =>
    new Date(start + i * DAY_MS).toISOString().slice(0, 10)
  );
}
export function monthSize(date: string) {
  dateEpoch(date);
  const year = Number(date.slice(0, 4)),
    month = Number(date.slice(5, 7));
  return month === 2
    ? year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
      ? 29
      : 28
    : [4, 6, 9, 11].includes(month)
      ? 30
      : 31;
}
export function activeOn<
  T extends { effectiveFrom: string; effectiveUntil: string | null },
>(policy: WorkQuantityPolicy<T>, date: string) {
  return (
    policy.status === 'published' &&
    date >= policy.definition.effectiveFrom &&
    (!policy.definition.effectiveUntil ||
      date <= policy.definition.effectiveUntil) &&
    (!policy.deactivatedFrom || date < policy.deactivatedFrom)
  );
}
/** A newer effective revision replaces the chain; expiry never revives an older revision. */
export function effectivePolicies<
  T extends { effectiveFrom: string; effectiveUntil: string | null },
>(policies: WorkQuantityPolicy<T>[], date: string): WorkQuantityPolicy<T>[] {
  const selected = new Map<string, WorkQuantityPolicy<T>>();
  for (const p of policies) {
    if (p.status !== 'published' || p.definition.effectiveFrom > date) continue;
    const old = selected.get(p.key);
    if (
      !old ||
      p.definition.effectiveFrom > old.definition.effectiveFrom ||
      (p.definition.effectiveFrom === old.definition.effectiveFrom &&
        p.revision > old.revision)
    )
      selected.set(p.key, p);
  }
  return [...selected.values()].filter((p) => activeOn(p, date));
}
const gcd = (a: bigint, b: bigint): bigint => {
  while (b) [a, b] = [b, a % b];
  return a;
};
function fractionBig(n: bigint, d: bigint): WorkQuantityFraction {
  if (n < 0n || d <= 0n) throw new RangeError('Invalid quantity fraction');
  const common = gcd(n, d),
    numerator = n / common,
    denominator = d / common;
  if (
    numerator > BigInt(Number.MAX_SAFE_INTEGER) ||
    denominator > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw new RangeError('Quantity fraction overflow');
  return { numerator: Number(numerator), denominator: Number(denominator) };
}
export function fraction(n: number, d = 1) {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d))
    throw new RangeError('Invalid quantity integer');
  return fractionBig(BigInt(n), BigInt(d));
}
export const addQuantity = (a: WorkQuantityFraction, b: WorkQuantityFraction) =>
  fractionBig(
    BigInt(a.numerator) * BigInt(b.denominator) +
      BigInt(b.numerator) * BigInt(a.denominator),
    BigInt(a.denominator) * BigInt(b.denominator)
  );
export const compareQuantity = (
  a: WorkQuantityFraction,
  b: WorkQuantityFraction
) => {
  const n =
    BigInt(a.numerator) * BigInt(b.denominator) -
    BigInt(b.numerator) * BigInt(a.denominator);
  return n < 0n ? -1 : n > 0n ? 1 : 0;
};
export const subtractQuantity = (
  a: WorkQuantityFraction,
  b: WorkQuantityFraction
) =>
  fractionBig(
    BigInt(a.numerator) * BigInt(b.denominator) -
      BigInt(b.numerator) * BigInt(a.denominator),
    BigInt(a.denominator) * BigInt(b.denominator)
  );
export const scaleQuantity = (
  value: WorkQuantityFraction,
  factor: WorkQuantityFraction,
  divisor: WorkQuantityFraction
) =>
  fractionBig(
    BigInt(value.numerator) *
      BigInt(factor.numerator) *
      BigInt(divisor.denominator),
    BigInt(value.denominator) *
      BigInt(factor.denominator) *
      BigInt(divisor.numerator)
  );
export const capQuantity = (
  value: WorkQuantityFraction,
  cap: WorkQuantityFraction | null
) =>
  cap && compareQuantity(value, cap) > 0
    ? fraction(cap.numerator, cap.denominator)
    : fraction(value.numerator, value.denominator);
export const totalBuckets = (b: WorkQuantityBuckets) =>
  QUANTITY_BUCKETS.reduce((sum, key) => sum + b[key], 0);
export const unique = <T>(values: T[]) => [...new Set(values)];
