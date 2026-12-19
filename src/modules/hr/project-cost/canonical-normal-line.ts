import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { PayrollWindowsLine } from '@/config/hr/payroll-windows';

import { calculatePayrollAmounts } from '../payroll-settlement/math';
import { validateFrozenWindowRounding } from '../payroll-windows/frozen-rounding';
import type { assessCanonicalTimeEvidence } from './canonical-time-evidence';

const fraction = z
  .object({
    numerator: z.number().int().nonnegative(),
    denominator: z.number().int().positive(),
  })
  .strict();
const exact = z
  .object({
    numerator: z.string().regex(/^(0|[1-9]\d*)$/),
    denominator: z.string().regex(/^[1-9]\d*$/),
  })
  .strict();
const lineSchema = z
  .object({
    kind: z.literal('calculated'),
    category: z.enum(['normal_time', 'premium_time']),
    key: z.string().min(1),
    id: z.string().min(1),
    sourceCount: z.number().int().min(1).max(1000),
    label: z.string().min(1),
    type: z.literal('earning'),
    unit: z.enum(['minute', 'hour']),
    quantity: exact,
    rate: z
      .object({
        currency: z.string().regex(/^[A-Z]{3}$/),
        minorUnits: z.number().int().nonnegative(),
        per: fraction,
      })
      .strict(),
    rounding: z.enum(['half_up', 'down', 'up']),
    exactMinorUnits: exact,
    amountCents: z.number().int().nonnegative(),
  })
  .passthrough()
  .refine((line) => line.id === line.key);
const availableEvidence = z
  .object({
    sourceKey: z.string().min(1),
    state: z.enum(['complete', 'partial', 'unallocated', 'zero_normal']),
    normalMinutes: z.number().int().min(0).max(1440),
    assignedNormalMinutes: z.number().int().min(0).max(1440),
    unassignedNormalMinutes: z.number().int().min(0).max(1440),
    allocations: z
      .array(
        z
          .object({
            projectId: z.string().min(1),
            projectCode: z.string().min(1),
            groupId: z.string().min(1),
            jobId: z.string().min(1),
            normalMinutes: z.number().int().positive().max(1440),
          })
          .strict()
      )
      .max(50),
  })
  .strict()
  .refine((row) => {
    const sum = row.allocations.reduce((n, part) => n + part.normalMinutes, 0);
    if (
      sum !== row.assignedNormalMinutes ||
      sum + row.unassignedNormalMinutes !== row.normalMinutes ||
      new Set(row.allocations.map((p) => p.jobId)).size !==
        row.allocations.length
    )
      return false;
    if (row.state === 'zero_normal')
      return row.normalMinutes === 0 && row.allocations.length === 0;
    if (row.state === 'complete')
      return row.normalMinutes > 0 && row.unassignedNormalMinutes === 0;
    if (row.state === 'unallocated')
      return (
        row.normalMinutes > 0 &&
        row.assignedNormalMinutes === 0 &&
        row.allocations.length === 0
      );
    return (
      row.normalMinutes > 0 &&
      row.assignedNormalMinutes > 0 &&
      row.unassignedNormalMinutes > 0
    );
  });
const unavailableEvidence = z
  .object({
    sourceKey: z.string().min(1),
    state: z.enum(['stale_time', 'stale_allocation', 'unsupported_rich_time']),
  })
  .strict();
const evidenceSchema = z
  .object({
    normalMinutesComplete: z.boolean(),
    rows: z
      .array(z.union([availableEvidence, unavailableEvidence]))
      .min(1)
      .max(1000),
  })
  .strict();

/**
 * Recomputes a canonical normal or standard-overtime line from attested minutes to
 * check the frozen quantity, rate, rounding and amount. No project money is
 * distributed. The caller must authenticate the complete frozen snapshot and
 * compare source keys with both stored line indexes before using the result.
 */
export function validateCanonicalNormalLine(input: {
  line: unknown;
  sourceKeys: string[];
  evidence: ReturnType<typeof assessCanonicalTimeEvidence>;
  isWindow?: boolean;
  basis?: 'normal' | 'overtime';
}) {
  const line = lineSchema.parse(input.line);
  const basis = input.basis ?? 'normal';
  if (basis !== 'normal' && basis !== 'overtime')
    throw Error('cost_invalid_time_basis');
  if (
    (basis === 'normal' && line.category !== 'normal_time') ||
    (basis === 'overtime' &&
      (line.category !== 'premium_time' || line.label !== 'canonical_overtime'))
  )
    throw Error('cost_unsupported_time_line');
  const evidence = evidenceSchema.parse(input.evidence);
  if (
    evidence.normalMinutesComplete !==
    evidence.rows.every(
      (row) => row.state === 'complete' || row.state === 'zero_normal'
    )
  )
    throw Error('cost_inconsistent_time_evidence');
  if (
    !Array.isArray(input.sourceKeys) ||
    !input.sourceKeys.length ||
    input.sourceKeys.length !== line.sourceCount ||
    new Set(input.sourceKeys).size !== input.sourceKeys.length ||
    evidence.rows.length !== input.sourceKeys.length
  )
    throw Error('cost_incomplete_source_assignments');
  const byKey = new Map(evidence.rows.map((row) => [row.sourceKey, row]));
  if (
    byKey.size !== input.sourceKeys.length ||
    input.sourceKeys.some((key) => !byKey.has(key))
  )
    throw Error('cost_incomplete_source_assignments');
  const rows = input.sourceKeys.map((key) => byKey.get(key)!);
  if (rows.some((row) => !('normalMinutes' in row)))
    return {
      verified: false as const,
      reason: 'time_evidence_unavailable' as const,
    };
  const quantities = rows.map((row) => ({
    sourceKey: row.sourceKey,
    quantity: {
      numerator: (row as { normalMinutes: number }).normalMinutes,
      denominator: line.unit === 'hour' ? 60 : 1,
    },
  }));
  const recalculated = calculatePayrollAmounts({
    currency: line.rate.currency,
    allocatedCents: 0,
    components: [
      {
        key: line.key,
        label: line.label,
        type: 'earning',
        unit: line.unit,
        rate: line.rate,
        rounding: line.rounding,
        quantities,
      },
    ],
  }).lines[0]!;
  const frozenWindow = input.isWindow
    ? validateFrozenWindowRounding(
        line.windowRounding,
        line as unknown as PayrollWindowsLine
      )
    : null;
  const expected = {
    key: line.key,
    label: line.label,
    type: line.type,
    unit: line.unit,
    sourceKeys: [...input.sourceKeys].sort(),
    quantity: line.quantity,
    rate: line.rate,
    rounding: line.rounding,
    exactMinorUnits: line.exactMinorUnits,
    amountCents:
      frozenWindow?.current.standaloneRoundedCents ?? line.amountCents,
  };
  if (!isDeepStrictEqual(recalculated, expected))
    throw Error('cost_payroll_snapshot_mismatch');
  return {
    verified: true as const,
    normalMinutes: quantities.reduce(
      (sum, row) => sum + row.quantity.numerator,
      0
    ),
    normalMinutesComplete: evidence.normalMinutesComplete,
  };
}
