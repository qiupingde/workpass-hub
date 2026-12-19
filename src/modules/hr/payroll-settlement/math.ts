import type {
  PayrollAmountInput,
  PayrollAmountResult,
  PayrollCalculatedLine,
} from '@/config/hr/payroll-calculation';

import {
  exact,
  fail,
  fraction,
  integer,
  PAYROLL_MAX_CENTS,
  round,
  serialize,
  sumFractions,
} from './math-fractions';

export { PayrollCalculationError } from './math-fractions';

/** Pure configured arithmetic: no rate defaults, eligibility inference or monetary side effects. */
export function calculatePayrollAmounts(
  input: PayrollAmountInput
): PayrollAmountResult {
  if (
    !input ||
    typeof input.currency !== 'string' ||
    !/^[A-Z]{3}$/.test(input.currency)
  )
    fail('payroll_invalid_currency');
  if (!Array.isArray(input.components) || input.components.length > 250)
    fail('payroll_component_capacity');
  // Zero pay items (e.g. no employment in the window) is not "too many".
  if (input.components.length < 1) fail('payroll_no_components');
  const allocatedCents = integer(input.allocatedCents, 0, PAYROLL_MAX_CENTS);
  const keys = new Set<string>();
  let rows = 0;
  const lines: PayrollCalculatedLine[] = input.components.map((component) => {
    if (
      !component ||
      typeof component.key !== 'string' ||
      !component.key.trim() ||
      component.key.length > 200 ||
      keys.has(component.key)
    )
      fail('payroll_component_key');
    keys.add(component.key);
    if (
      typeof component.label !== 'string' ||
      !component.label.trim() ||
      component.label.length > 200
    )
      fail('payroll_component_label');
    if (!['earning', 'deduction'].includes(component.type))
      fail('payroll_component_type');
    if (
      !['minute', 'hour', 'day', 'occurrence', 'period'].includes(
        component.unit
      )
    )
      fail('payroll_quantity_unit');
    if (!component.rate || component.rate.currency !== input.currency)
      fail('payroll_currency_mismatch');
    const rateCents = integer(component.rate.minorUnits, 0, PAYROLL_MAX_CENTS);
    const per = fraction(component.rate.per, true);
    if (
      !Array.isArray(component.quantities) ||
      component.quantities.length < 1 ||
      component.quantities.length > 5000
    )
      fail('payroll_quantity_capacity');
    rows += component.quantities.length;
    if (rows > 10000) fail('payroll_quantity_capacity');
    const sources = new Set<string>();
    const quantities: ReturnType<typeof fraction>[] = [];
    for (const row of component.quantities) {
      if (
        !row ||
        typeof row.sourceKey !== 'string' ||
        !row.sourceKey.trim() ||
        row.sourceKey.length > 300 ||
        sources.has(row.sourceKey)
      )
        fail('payroll_duplicate_quantity_source');
      sources.add(row.sourceKey);
      quantities.push(fraction(row.quantity));
    }
    const quantity = sumFractions(quantities);
    const amount = exact(
      quantity.n * BigInt(rateCents) * per.d,
      quantity.d * per.n
    );
    return {
      key: component.key,
      label: component.label,
      type: component.type,
      unit: component.unit,
      sourceKeys: [...sources].sort(),
      quantity: serialize(quantity),
      rate: { ...component.rate, per: { ...component.rate.per } },
      rounding: component.rounding,
      exactMinorUnits: serialize(amount),
      amountCents: round(amount, component.rounding),
    };
  });
  const total = (type: PayrollCalculatedLine['type']) => {
    const amount = lines
      .filter((line) => line.type === type)
      .reduce((sum, line) => sum + BigInt(line.amountCents), 0n);
    if (amount > BigInt(PAYROLL_MAX_CENTS)) fail('payroll_amount_limit');
    return Number(amount);
  };
  const grossCents = total('earning'),
    otherDeductionsCents = total('deduction');
  const netCents = grossCents - otherDeductionsCents - allocatedCents;
  if (netCents < 0) fail('payroll_deductions_exceed_gross');
  return {
    currency: input.currency,
    lines,
    grossCents,
    otherDeductionsCents,
    allocatedCents,
    netCents,
  };
}
