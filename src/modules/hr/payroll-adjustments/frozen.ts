import { z } from 'zod';

import type {
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
} from '@/config/db/hr-payroll-adjustment-schema';
import type {
  PayrollAdjustmentLine,
  PayrollAdjustmentPreview,
} from '@/config/hr/payroll-adjustments';
import type { PayrollSettlementSourceRow } from '@/config/hr/payroll-settlement';

import { date, hash, HrError, id, month } from '../payroll-settlement/shared';
import { add, exact, parseExact, rateIdentity, serialize } from './math';
import { intentSchema, INVALID, rateSchema, signedEffect } from './shared';

const amount = z.number().int().min(0).max(100_000_000),
  signed = z.number().int().min(-100_000_000).max(100_000_000);
const fraction = z
  .object({
    numerator: z.string().regex(/^(0|[1-9]\d{0,79})$/),
    denominator: z.string().regex(/^[1-9]\d{0,79}$/),
  })
  .strict();
const effect = z
  .object({
    direction: z.enum(['payable', 'recoverable', 'none']),
    amountCents: amount,
    currency: z.literal('SGD'),
  })
  .strict()
  .refine((e) => (e.direction === 'none') === (e.amountCents === 0));
const unit = z.enum(['minute', 'hour', 'day', 'occurrence', 'period']);
const dates = z
  .array(date)
  .min(1)
  .max(366)
  .refine((v) => new Set(v).size === v.length);
const line = z
  .object({
    id,
    originalLineId: id,
    label: z.string(),
    type: z.enum(['earning', 'deduction']),
    category: z.string(),
    actualDates: dates,
    quantity: fraction,
    unit,
    rate: rateSchema.nullable(),
    rateSegments: z
      .array(
        z
          .object({ actualDates: dates, quantity: fraction, rate: rateSchema })
          .strict()
      )
      .min(1)
      .max(366),
    effect,
    beforeCents: signed,
    targetCents: signed,
    employeeExplanation: z.string(),
    sourceCount: z.number().int().min(1).max(1000),
  })
  .strict();
const buckets = z
  .object({
    normal: z.number().int().nonnegative(),
    early_ot: z.number().int().nonnegative(),
    late_ot: z.number().int().nonnegative(),
    rest_day: z.number().int().nonnegative(),
    public_holiday: z.number().int().nonnegative(),
  })
  .strict();
const source = z
  .object({
    reference: z
      .object({
        key: z.string(),
        kind: z.enum([
          'timesheet',
          'attendance_calculation',
          'quantity_statement',
          'leave',
          'advance',
          'allocation',
          'payroll_policy',
          'manual_coverage',
        ]),
        id: id.nullable(),
        version: z.number().int().positive().nullable(),
        label: z.string(),
        businessDate: date.nullable(),
        actualDates: z.array(date),
        canOpenRecord: z.boolean(),
        leaveDetailScope: z.enum(['mine', 'review']).nullable().optional(),
      })
      .strict(),
    adopted: z.boolean(),
    componentKeys: z.array(z.string()),
    canonicalMinutes: z
      .object({
        normal: z.number().int().nonnegative(),
        overtime: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    selectedMinutes: buckets.nullable(),
    quantity: fraction.nullable(),
    quantityUnit: unit.nullable(),
    issueCodes: z.array(z.string()),
  })
  .strict();
const settlement = z
  .object({
    availability: z.literal('available'),
    observedAt: z.number().int(),
    earnedCents: amount,
    settledAdvanceCents: amount,
    targetNetCents: signed,
    paidCents: z.number().int().nonnegative(),
    returnedCents: z.number().int().nonnegative(),
    netCashCents: z.number().int(),
    payableCents: z.number().int().nonnegative(),
    bankReservedCents: z.number().int().nonnegative(),
    availableToPayCents: z.number().int().nonnegative(),
    recoverableCents: z.number().int().nonnegative(),
    version: z.number().int().nonnegative(),
    canRecordReturn: z.boolean(),
  })
  .strict();
const original = z
  .object({
    id,
    version: z.number().int().positive(),
    person: z
      .object({
        id,
        name: z.string(),
        personCode: z.string(),
        status: z.string(),
      })
      .strict(),
    period: z
      .object({
        kind: z.enum(['source_month', 'regular_window']),
        windowId: id.nullable(),
        startOn: date,
        endOn: date,
        postingMonth: month,
        scheduledPayOn: date.nullable(),
        naturalMonths: z.array(month),
        timezone: z.string().min(1),
        fixedAllowancePosting: z.literal('month_end').nullable(),
      })
      .strict(),
    currency: z.literal('SGD'),
    frozenGrossCents: amount,
    frozenDeductionsCents: amount,
    frozenAdvanceCents: amount,
    frozenNetCents: signed,
    sourceFingerprint: z.string(),
    lineageVersion: z.number().int().nonnegative(),
    currentSettlement: settlement,
    canRevalue: z.boolean(),
    blockerCodes: z.array(z.string()),
  })
  .strict();
const savedSchema = z
  .object({
    representation: z.literal('payroll_adjustments_v3'),
    status: z.literal('ready'),
    original,
    intent: intentSchema,
    sourceFingerprint: z.string(),
    intentFingerprint: z.string(),
    effect,
    beforeEarnedCents: amount,
    targetEarnedCents: amount,
    targetNetCents: signed,
    payableCreatedCents: amount,
    payableReleasedCents: amount,
    recoveryCreatedCents: amount,
    recoveryReleasedCents: amount,
    lines: z.array(line).min(1).max(250),
    sources: z.array(source).max(1000),
    blockerCodes: z.array(z.string()).length(0),
    canCreate: z.boolean(),
  })
  .strict();
type Saved = Omit<PayrollAdjustmentPreview, 'lines' | 'sources' | 'status'> & {
  status: 'ready';
  lines: PayrollAdjustmentLine[];
  sources: PayrollSettlementSourceRow[];
};

/** A frozen result is untrusted persisted data. Validate shape and all cross-field money/identity invariants before projecting it. */
export function validateFrozenCalculation(
  c: typeof hrPayrollAdjustment.$inferSelect,
  r: typeof hrPayrollAdjustmentCalculation.$inferSelect
): Saved {
  try {
    const input = intentSchema.parse(JSON.parse(r.inputJson)),
      s = savedSchema.parse(JSON.parse(r.resultJson));
    if (
      r.personId !== c.personId ||
      s.original.id !== c.originalPayrollId ||
      s.original.person.id !== c.personId ||
      input.originalPayrollId !== c.originalPayrollId ||
      input.postingMonth !== c.postingMonth ||
      input.scheduledPayOn !== c.scheduledPayOn ||
      hash(input) !== r.intentFingerprint ||
      hash(s.intent) !== r.intentFingerprint ||
      s.intentFingerprint !== r.intentFingerprint ||
      s.sourceFingerprint !== r.sourceFingerprint ||
      s.targetNetCents !==
        s.targetEarnedCents - s.original.frozenAdvanceCents ||
      signedEffect(s.effect) !== s.targetEarnedCents - s.beforeEarnedCents
    )
      throw Error();
    let before = 0,
      target = 0;
    const atomSchema = z
      .object({
        id: z.string(),
        originalLineId: id,
        sourceKey: z.string(),
        date,
        category: z.string(),
        group: z.string(),
        label: z.string(),
        type: z.enum(['earning', 'deduction']),
        unit,
        quantity: fraction,
        allocatedCents: signed,
        rate: rateSchema,
        employeeExplanation: z.string(),
      })
      .strict();
    const atoms = z
      .array(atomSchema)
      .min(1)
      .max(100000)
      .parse(JSON.parse(r.valuationJson));
    if (
      new Set(s.lines.map((l) => l.id)).size !== s.lines.length ||
      atoms.some((a) => !s.lines.some((l) => l.id === a.originalLineId))
    )
      throw Error();
    for (const l of s.lines) {
      const sign = l.type === 'earning' ? 1 : -1;
      before += sign * l.beforeCents;
      target += sign * l.targetCents;
      const a = atoms.filter((a) => a.originalLineId === l.id),
        segmentDates = l.rateSegments.flatMap((s) => s.actualDates);
      if (
        !a.length ||
        l.originalLineId !== l.id ||
        signedEffect(l.effect) !== sign * (l.targetCents - l.beforeCents) ||
        a.some(
          (a) =>
            a.allocatedCents !== l.targetCents ||
            a.type !== l.type ||
            a.unit !== l.unit ||
            a.label !== l.label ||
            a.category !== l.category
        ) ||
        hash([...new Set(a.map((a) => a.date))].sort()) !==
          hash([...l.actualDates].sort()) ||
        new Set(segmentDates).size !== segmentDates.length ||
        hash([...segmentDates].sort()) !== hash([...l.actualDates].sort())
      )
        throw Error();
      if (
        hash(
          serialize(
            a.reduce((n, a) => add(n, parseExact(a.quantity)), exact(0n, 1n))
          )
        ) !== hash(serialize(parseExact(l.quantity)))
      )
        throw Error();
      for (const segment of l.rateSegments) {
        const sa = a.filter((a) => segment.actualDates.includes(a.date));
        if (
          sa.some(
            (a) =>
              hash(rateIdentity(a.rate)) !== hash(rateIdentity(segment.rate))
          ) ||
          hash(
            serialize(
              sa.reduce((n, a) => add(n, parseExact(a.quantity)), exact(0n, 1n))
            )
          ) !== hash(serialize(parseExact(segment.quantity)))
        )
          throw Error();
      }
      if (
        (l.rateSegments.length === 1) !== (l.rate !== null) ||
        (l.rate &&
          hash(rateIdentity(l.rate)) !==
            hash(rateIdentity(l.rateSegments[0]!.rate)))
      )
        throw Error();
    }
    if (before !== s.beforeEarnedCents || target !== s.targetEarnedCents)
      throw Error();
    return s;
  } catch {
    throw new HrError(INVALID, 409);
  }
}
