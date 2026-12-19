import { z } from 'zod';

import type { PayrollSettlementPolicyDefinition } from '@/config/hr/payroll-settlement';

const integer = z.number().int().min(0).max(1_000_000_000);
const positive = integer.refine(
  (v) => v > 0,
  'A rate quantity must be positive.'
);
const date = z.iso.date().refine((v) => v >= '2000-01-01' && v <= '2199-12-31');
const rounding = z.enum(['half_up', 'down', 'up']);
const unit = z.enum(['minute', 'hour']);
const rate = z
  .object({
    currency: z.literal('SGD'),
    minorUnits: z.number().int().min(0).max(100_000_000),
    per: z.object({ numerator: positive, denominator: positive }).strict(),
    rounding,
  })
  .strict();
const coverageRate = z
  .object({ enabled: z.boolean(), rate: rate.nullable() })
  .strict()
  .refine(
    (v) => v.enabled === (v.rate !== null),
    'Enabled deductions require a rate; disabled deductions must have no rate.'
  );
export const payrollPolicyDefinition = z
  .object({
    name: z.string().trim().min(1).max(120),
    effectiveFrom: date,
    effectiveUntil: date.nullable(),
    applicabilityNote: z.string().trim().min(1).max(2000),
    currency: z.literal('SGD'),
    timeBasis: z.enum(['canonical', 'rich_counted', 'confirmed_adjusted']),
    actualDateAllocation: z.enum(['earliest_first', 'latest_first']),
    base: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('monthly_salary'),
          amountCents: z.number().int().min(0).max(100_000_000),
          proration: z.literal('calendar_days'),
          eligibleDays: z.literal('confirmed_employment'),
          rounding,
        })
        .strict(),
      z.object({ kind: z.literal('normal_time'), unit, rate }).strict(),
    ]),
    premiumRates: z
      .array(
        z
          .object({
            bucket: z.enum([
              'canonical_overtime',
              'early_ot',
              'late_ot',
              'rest_day',
              'public_holiday',
            ]),
            unit,
            rate,
          })
          .strict()
      )
      .max(4),
    deductions: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('not_applicable_to_normal_time') }).strict(),
      z
        .object({
          kind: z.literal('explicit_coverage'),
          unpaidLeave: coverageRate,
          absence: coverageRate,
          normalAdjustment: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('ignore_for_monthly_salary') }).strict(),
            z.object({ kind: z.literal('deduct_with_rate'), rate }).strict(),
          ]),
          unit,
          overlapPriority: z.literal('unpaid_leave_first'),
        })
        .strict(),
    ]),
    rosterUnpaid: z
      .object({
        attribution: z.literal('business_date'),
        rateDate: z.literal('business_date'),
        roundingScope: z.literal('per_request_business_date'),
      })
      .strict()
      .optional(),
    allowances: z
      .object({ basis: z.literal('confirmed_statements'), rounding })
      .strict(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (v.effectiveUntil !== null && v.effectiveUntil < v.effectiveFrom)
      issue(
        ['effectiveUntil'],
        'The end date must not precede the start date.'
      );
    const seen = new Set<string>();
    v.premiumRates.forEach((entry, index) => {
      if (seen.has(entry.bucket))
        issue(
          ['premiumRates', index, 'bucket'],
          'Each premium bucket may have only one rate.'
        );
      seen.add(entry.bucket);
      if (
        (v.timeBasis === 'canonical') !==
        (entry.bucket === 'canonical_overtime')
      )
        issue(
          ['premiumRates', index, 'bucket'],
          'Canonical and detailed overtime buckets cannot be mixed.'
        );
    });
    if (
      (v.base.kind === 'normal_time') !==
      (v.deductions.kind === 'not_applicable_to_normal_time')
    )
      issue(
        ['deductions'],
        'Normal-time earnings cannot also deduct unworked time; monthly salary requires explicit coverage settings.'
      );
    if (
      v.rosterUnpaid &&
      (v.deductions.kind !== 'explicit_coverage' ||
        !v.deductions.unpaidLeave.enabled ||
        v.deductions.unit !== 'minute')
    )
      issue(
        ['rosterUnpaid'],
        'Roster unpaid leave requires an explicit enabled per-minute rate.'
      );
    if (
      v.deductions.kind === 'explicit_coverage' &&
      v.deductions.normalAdjustment.kind === 'deduct_with_rate'
    ) {
      if (v.timeBasis !== 'confirmed_adjusted')
        issue(
          ['deductions', 'normalAdjustment'],
          'Normal adjustment deductions require confirmed adjusted quantities.'
        );
      if (v.deductions.absence.enabled)
        issue(
          ['deductions', 'absence'],
          'Absence and normal adjustment deductions cannot both be enabled.'
        );
    }
  });

/** No guessed defaults or statutory multipliers. Used by writes and source calculation alike. */
export function parsePayrollPolicy(
  raw: unknown
): PayrollSettlementPolicyDefinition {
  return payrollPolicyDefinition.parse(raw);
}
