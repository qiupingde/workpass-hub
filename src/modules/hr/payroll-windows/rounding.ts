import type {
  PayrollExactFraction,
  PayrollRounding,
} from '@/config/hr/payroll-calculation';

import {
  add,
  exact,
  fail,
  integer,
  PAYROLL_MAX_CENTS,
  round,
  serialize,
  type Exact,
} from '../payroll-settlement/math-fractions';

/** A person has at most 31 disjoint one-day regular windows in a natural month. */
export const PAYROLL_MONTH_COMPONENT_MAX_CENTS = 31 * PAYROLL_MAX_CENTS;

export interface PayrollWindowComponentAllocationInput {
  priorExactMinorUnits: PayrollExactFraction;
  priorRoundedCents: number;
  currentExactMinorUnits: PayrollExactFraction;
  rounding: PayrollRounding;
}

function parseExact(value: PayrollExactFraction): Exact {
  if (
    !value ||
    typeof value.numerator !== 'string' ||
    typeof value.denominator !== 'string' ||
    !/^(0|[1-9][0-9]{0,79})$/.test(value.numerator) ||
    !/^[1-9][0-9]{0,79}$/.test(value.denominator)
  )
    fail('payroll_invalid_fraction');
  return exact(BigInt(value.numerator), BigInt(value.denominator));
}

function roundCumulative(value: Exact, mode: PayrollRounding) {
  if (!['half_up', 'down', 'up'].includes(mode))
    fail('payroll_rounding_required');
  let cents = value.n / value.d;
  const remainder = value.n % value.d;
  if (
    (mode === 'half_up' && remainder * 2n >= value.d) ||
    (mode === 'up' && remainder > 0n)
  )
    cents++;
  if (cents > BigInt(PAYROLL_MONTH_COMPONENT_MAX_CENTS))
    fail('payroll_window_component_capacity');
  return Number(cents);
}

/**
 * Exact incremental allocation. Reuses M3A fraction semantics, with a separate
 * cumulative limit. It neither reads nor mutates ledger state; the caller must
 * CAS every captured head and freeze this result with the payroll approval.
 */
export function allocatePayrollWindowComponent(
  input: PayrollWindowComponentAllocationInput
) {
  if (!input || typeof input !== 'object') fail('payroll_invalid_fraction');
  const prior = parseExact(input.priorExactMinorUnits),
    current = parseExact(input.currentExactMinorUnits),
    priorRoundedCents = integer(
      input.priorRoundedCents,
      0,
      PAYROLL_MONTH_COMPONENT_MAX_CENTS
    );
  if (roundCumulative(prior, input.rounding) !== priorRoundedCents)
    fail('payroll_window_rounding_changed');
  const standaloneRoundedCents = round(current, input.rounding),
    cumulative = add(prior, current),
    cumulativeRoundedCents = roundCumulative(cumulative, input.rounding),
    allocatedCents = cumulativeRoundedCents - priorRoundedCents;
  if (allocatedCents < 0 || allocatedCents > PAYROLL_MAX_CENTS)
    fail('payroll_amount_limit');
  return {
    prior: {
      exactMinorUnits: serialize(prior),
      roundedCents: priorRoundedCents,
    },
    current: {
      exactMinorUnits: serialize(current),
      standaloneRoundedCents,
      allocatedCents,
      roundingAdjustmentCents: allocatedCents - standaloneRoundedCents,
    },
    cumulative: {
      exactMinorUnits: serialize(cumulative),
      roundedCents: cumulativeRoundedCents,
    },
  };
}
