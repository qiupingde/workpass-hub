import type { PayrollSettlementPolicyDefinition } from '../../src/config/hr/payroll-settlement';

/** Explicit synthetic values, unrelated to statutory salary or deduction rates. */
export function monthlyPayrollPolicy(): PayrollSettlementPolicyDefinition {
  return {
    name: 'Synthetic monthly salary',
    effectiveFrom: '2030-01-01',
    effectiveUntil: null,
    applicabilityNote: 'Explicit synthetic company policy for testing.',
    currency: 'SGD',
    timeBasis: 'canonical',
    actualDateAllocation: 'earliest_first',
    base: {
      kind: 'monthly_salary',
      amountCents: 300_000,
      proration: 'calendar_days',
      eligibleDays: 'confirmed_employment',
      rounding: 'half_up',
    },
    premiumRates: [
      {
        bucket: 'canonical_overtime',
        unit: 'hour',
        rate: {
          currency: 'SGD',
          minorUnits: 2000,
          per: { numerator: 1, denominator: 1 },
          rounding: 'half_up',
        },
      },
    ],
    deductions: {
      kind: 'explicit_coverage',
      unpaidLeave: { enabled: false, rate: null },
      absence: { enabled: false, rate: null },
      normalAdjustment: { kind: 'ignore_for_monthly_salary' },
      unit: 'minute',
      overlapPriority: 'unpaid_leave_first',
    },
    allowances: { basis: 'confirmed_statements', rounding: 'half_up' },
  };
}
