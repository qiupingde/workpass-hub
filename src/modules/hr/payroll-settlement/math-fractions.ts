import type {
  PayrollExactFraction,
  PayrollFraction,
  PayrollRounding,
} from '@/config/hr/payroll-calculation';

export const PAYROLL_MAX_CENTS = 100_000_000;
const MAX_FRACTION_INPUT = 1_000_000_000;
const MAX_EXACT = 10n ** 80n;
export class PayrollCalculationError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = 'PayrollCalculationError';
  }
}
export function fail(code: string): never {
  throw new PayrollCalculationError(code);
}
export function integer(value: unknown, min: number, max: number): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    fail('payroll_invalid_integer');
  return value;
}
export interface Exact {
  n: bigint;
  d: bigint;
}
const gcd = (a: bigint, b: bigint): bigint => {
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
};
export function exact(n: bigint, d: bigint): Exact {
  if (n < 0n || d <= 0n) fail('payroll_invalid_fraction');
  const divisor = gcd(n, d);
  n /= divisor;
  d /= divisor;
  if (n >= MAX_EXACT || d >= MAX_EXACT) fail('payroll_fraction_capacity');
  return { n, d };
}
export function fraction(value: PayrollFraction, positive = false): Exact {
  if (!value || typeof value !== 'object') fail('payroll_invalid_fraction');
  return exact(
    BigInt(integer(value.numerator, positive ? 1 : 0, MAX_FRACTION_INPUT)),
    BigInt(integer(value.denominator, 1, MAX_FRACTION_INPUT))
  );
}
export function add(a: Exact, b: Exact): Exact {
  const common = gcd(a.d, b.d);
  return exact(
    a.n * (b.d / common) + b.n * (a.d / common),
    a.d * (b.d / common)
  );
}

/** Canonical grouping makes the explicit precision budget independent of row order. */
export function sumFractions(values: Exact[]): Exact {
  const grouped = new Map<string, bigint>();
  for (const value of values) {
    const key = value.d.toString();
    grouped.set(key, (grouped.get(key) ?? 0n) + value.n);
  }
  const normalized = [...grouped].map(([d, n]) => exact(n, BigInt(d)));
  normalized.sort((a, b) =>
    a.d < b.d ? -1 : a.d > b.d ? 1 : a.n < b.n ? -1 : a.n > b.n ? 1 : 0
  );
  return normalized.reduce(add, exact(0n, 1n));
}
export function serialize(value: Exact): PayrollExactFraction {
  return { numerator: value.n.toString(), denominator: value.d.toString() };
}
export function round(value: Exact, mode: PayrollRounding): number {
  if (!['half_up', 'down', 'up'].includes(mode))
    fail('payroll_rounding_required');
  let result = value.n / value.d;
  const remainder = value.n % value.d;
  if (
    (mode === 'half_up' && remainder * 2n >= value.d) ||
    (mode === 'up' && remainder > 0n)
  )
    result++;
  if (result > BigInt(PAYROLL_MAX_CENTS)) fail('payroll_amount_limit');
  return Number(result);
}
