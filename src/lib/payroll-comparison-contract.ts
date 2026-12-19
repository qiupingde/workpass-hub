import { z } from 'zod';

const cents = z
  .number()
  .int()
  .min(Number.MIN_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const issue = z.enum([
  'legacy_or_adjustment',
  'currency',
  'correction',
  'missing_snapshot',
  'unknown_range',
  'unassigned_source',
  'source_unsupported',
  'overlap',
  'invalid_totals',
]);
const item = z
  .object({
    type: z.string(),
    category: z.string(),
    label: z.string(),
    systemLabel: z.literal('expense_claim').nullable(),
    amountCents: cents,
    payrollIds: z.array(z.string().min(1)),
    adjustmentIds: z.array(z.string().min(1)),
    leaveSourceIds: z.array(z.string().min(1)),
  })
  .strict();
const period = z
  .object({
    postingMonth: z.string(),
    state: z.enum(['available', 'unsupported', 'empty']),
    reason: issue.nullable(),
    personCount: count.nullable(),
    basePayrollCount: count.nullable(),
    netCents: cents.nullable(),
    grossCents: cents.nullable(),
    otherDeductionsCents: cents.nullable(),
    allocatedCents: cents.nullable(),
    items: z.array(item),
  })
  .strict();
const response = z
  .object({
    basis: z.literal(
      'approved_original_and_verified_adjustment_posting_month_v2'
    ),
    currency: z.literal('SGD'),
    previous: period,
    current: period,
    changePercent: z.number().finite().nullable(),
  })
  .strict();

/** Reject stale or incompatible financial summaries instead of showing partial data as complete. */
export function parsePayrollComparison(raw: unknown, month: string) {
  if (!/^(20\d{2}|21\d{2})-(0[1-9]|1[0-2])$/.test(month) || month < '2000-02')
    throw Error('Invalid comparison month');
  const v = response.parse(raw);
  const [year, m] = month.split('-').map(Number);
  const prior =
    m === 1 ? `${year! - 1}-12` : `${year}-${String(m! - 1).padStart(2, '0')}`;
  if (v.current.postingMonth !== month || v.previous.postingMonth !== prior)
    throw Error('Comparison period mismatch');
  for (const p of [v.previous, v.current]) {
    const fields = [
      p.personCount,
      p.basePayrollCount,
      p.netCents,
      p.grossCents,
      p.otherDeductionsCents,
      p.allocatedCents,
    ];
    if (p.state !== 'available') {
      if (
        fields.some((x) => x !== null) ||
        p.items.length ||
        (p.state === 'empty' ? p.reason !== null : p.reason === null)
      )
        throw Error('Invalid unavailable comparison');
      continue;
    }
    if (
      p.reason !== null ||
      fields.some((x) => x === null) ||
      !p.personCount ||
      p.netCents === null ||
      p.grossCents === null ||
      p.otherDeductionsCents === null ||
      p.allocatedCents === null ||
      BigInt(p.grossCents) -
        BigInt(p.otherDeductionsCents) -
        BigInt(p.allocatedCents) !==
        BigInt(p.netCents)
    )
      throw Error('Invalid comparison totals');
  }
  const a = v.previous,
    b = v.current;
  const comparable =
    a.state === 'available' &&
    b.state === 'available' &&
    !!a.basePayrollCount &&
    !!b.basePayrollCount &&
    a.netCents !== null &&
    a.netCents > 0 &&
    b.netCents !== null &&
    b.netCents >= 0;
  const expected = comparable
    ? ((b.netCents! - a.netCents!) / a.netCents!) * 100
    : null;
  if (v.changePercent !== expected) throw Error('Invalid comparison change');
  return v;
}
