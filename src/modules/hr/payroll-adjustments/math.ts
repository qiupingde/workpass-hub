import type { PayrollAdjustmentRate } from '@/config/hr/payroll-adjustments';
import type {
  PayrollExactFraction,
  PayrollRounding,
} from '@/config/hr/payroll-calculation';

import {
  add,
  exact,
  serialize,
  type Exact,
} from '../payroll-settlement/math-fractions';
import { hash, HrError } from './shared';

export { exact, add, serialize, type Exact };
export function parseExact(v: PayrollExactFraction): Exact {
  if (
    !v ||
    !/^(0|[1-9]\d{0,79})$/.test(v.numerator) ||
    !/^[1-9]\d{0,79}$/.test(v.denominator)
  )
    throw new HrError('Invalid exact payroll quantity.', 409);
  return exact(BigInt(v.numerator), BigInt(v.denominator));
}
export function subtract(a: Exact, b: Exact) {
  return exact(a.n * b.d - b.n * a.d, a.d * b.d);
}
export function rounded(v: Exact, mode: PayrollRounding, max = 3_100_000_000) {
  let q = v.n / v.d,
    r = v.n % v.d;
  if ((mode === 'half_up' && r * 2n >= v.d) || (mode === 'up' && r > 0)) q++;
  if (!['half_up', 'down', 'up'].includes(mode) || q > BigInt(max))
    throw new HrError('Payroll amount exceeds capacity.', 422);
  return Number(q);
}
export function price(q: Exact, r: PayrollAdjustmentRate) {
  return exact(
    q.n * BigInt(r.minorUnits) * BigInt(r.per.denominator),
    q.d * BigInt(r.per.numerator)
  );
}
export function sameExact(a: PayrollExactFraction, b: PayrollExactFraction) {
  const x = parseExact(a),
    y = parseExact(b);
  return x.n === y.n && x.d === y.d;
}
export function rateIdentity(r: PayrollAdjustmentRate) {
  const f = exact(
    BigInt(r.minorUnits) * BigInt(r.per.denominator),
    BigInt(r.per.numerator)
  );
  return {
    currency: 'SGD',
    rounding: r.rounding,
    numerator: String(f.n),
    denominator: String(f.d),
  };
}
export interface ValuationAtom {
  id: string;
  originalLineId: string;
  sourceKey: string;
  date: string;
  category: string;
  group: string;
  label: string;
  type: 'earning' | 'deduction';
  unit: 'minute' | 'hour' | 'day' | 'occurrence' | 'period';
  quantity: PayrollExactFraction;
  allocatedCents: number;
  rate: PayrollAdjustmentRate;
  employeeExplanation: string;
}
export function economicKey(
  a: Pick<
    ValuationAtom,
    'category' | 'group' | 'type' | 'unit' | 'rate' | 'date'
  >,
  monthly = true
) {
  return hash({
    category: a.category,
    group: a.group,
    type: a.type,
    unit: a.unit,
    rate: rateIdentity(a.rate),
    ...(monthly ? { naturalMonth: a.date.slice(0, 7) } : {}),
  });
}
export function groupAtoms(atoms: ValuationAtom[]) {
  const groups = new Map<
    string,
    {
      key: string;
      month: string;
      type: 'earning' | 'deduction';
      rounding: PayrollRounding;
      exact: Exact;
      atoms: ValuationAtom[];
    }
  >();
  for (const a of atoms) {
    const key = economicKey(a),
      g = groups.get(key) ?? {
        key,
        month: a.date.slice(0, 7),
        type: a.type,
        rounding: a.rate.rounding,
        exact: exact(0n, 1n),
        atoms: [],
      };
    g.exact = add(g.exact, price(parseExact(a.quantity), a.rate));
    g.atoms.push(a);
    groups.set(key, g);
  }
  return groups;
}
/** Rebalance within one original only. New payments are explicit, never negative cash. */
export function normalizeObligations(
  target: number,
  netCash: number,
  balances: Array<{
    id: string;
    sequence: number;
    balanceCents: number;
    capacityCents: number;
  }>,
  bankReserved: number
) {
  if (
    ![target, netCash, bankReserved].every(Number.isSafeInteger) ||
    bankReserved < 0
  )
    throw new HrError('Invalid payroll settlement.', 409);
  const payable = Math.max(target - netCash, 0),
    recoverable = Math.max(netCash - target, 0);
  if (
    payable > 3_100_000_000 ||
    recoverable > 3_100_000_000 ||
    bankReserved > payable
  )
    throw new HrError('Payroll settlement exceeds capacity.', 409);
  const next = balances.map((x) => ({ ...x }));
  let difference = payable - next.reduce((n, x) => n + x.balanceCents, 0);
  if (difference < 0) {
    for (const x of [...next].sort(
      (a, b) => b.sequence - a.sequence || b.id.localeCompare(a.id)
    )) {
      const take = Math.min(-difference, x.balanceCents);
      x.balanceCents -= take;
      difference += take;
      if (!difference) break;
    }
  } else if (difference > 0) {
    for (const x of [...next].sort(
      (a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id)
    )) {
      const take = Math.min(
        difference,
        Math.max(0, x.capacityCents - x.balanceCents)
      );
      x.balanceCents += take;
      difference -= take;
      if (!difference) break;
    }
  }
  return { balances: next, payable, recoverable, unallocatedCents: difference };
}
