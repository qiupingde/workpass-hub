import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { PayrollAdjustmentEffect } from '@/config/hr/payroll-adjustments';
import type { HrContext } from '@/config/hr/types';

import {
  cents,
  date,
  HrError,
  id,
  key,
  month,
  note,
  reason,
  version,
} from '../payroll-settlement/shared';

export * from '../payroll-settlement/shared';
export const CHANGED_ADJUSTMENT =
  'Payroll adjustment inputs or settlement changed. Preview again before continuing.';
export const INVALID = 'The frozen payroll valuation cannot be verified.';
export const BANK_BLOCKED =
  'Release outstanding bank reservations before changing this payroll settlement.';
export const rateSchema = z
  .object({
    minorUnits: cents,
    per: z
      .object({
        numerator: z.number().int().min(1).max(1_000_000_000),
        denominator: z.number().int().min(1).max(1_000_000_000),
      })
      .strict(),
    rounding: z.enum(['half_up', 'down', 'up']),
  })
  .strict();
export const intentSchema = z
  .object({
    kind: z.literal('revaluation'),
    originalPayrollId: id,
    postingMonth: month,
    scheduledPayOn: date,
    rateChanges: z
      .array(
        z
          .object({
            originalLineId: id,
            effectiveFrom: date,
            effectiveUntil: date,
            rate: rateSchema,
            employeeExplanation: reason,
          })
          .strict()
      )
      .min(1)
      .max(250),
    employeeNote: note,
    managementReason: reason,
  })
  .strict()
  .superRefine((v, ctx) => {
    for (let i = 0; i < v.rateChanges.length; i++) {
      const a = v.rateChanges[i]!;
      if (a.effectiveUntil < a.effectiveFrom)
        ctx.addIssue({ code: 'custom', message: 'Invalid rate interval' });
      for (let j = 0; j < i; j++) {
        const b = v.rateChanges[j]!;
        if (
          a.originalLineId === b.originalLineId &&
          a.effectiveFrom <= b.effectiveUntil &&
          b.effectiveFrom <= a.effectiveUntil
        )
          ctx.addIssue({ code: 'custom', message: 'Rate intervals overlap' });
      }
    }
  });
export const identitySchema = z
  .object({ id, version, idempotencyKey: key })
  .strict();
export const saveSchema = z
  .object({
    intent: intentSchema,
    expectedSourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    expectedIntentFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    idempotencyKey: key,
  })
  .strict();
export function effect(signed: number): PayrollAdjustmentEffect {
  if (!Number.isSafeInteger(signed) || Math.abs(signed) > 100_000_000)
    throw new HrError('Payroll adjustment exceeds the supported amount.', 422);
  return {
    direction: signed > 0 ? 'payable' : signed < 0 ? 'recoverable' : 'none',
    amountCents: Math.abs(signed),
    currency: 'SGD',
  };
}
export const signedEffect = (e: PayrollAdjustmentEffect) =>
  (e.direction === 'payable' ? 1 : e.direction === 'recoverable' ? -1 : 0) *
  e.amountCents;
export async function caseRow(ctx: HrContext, value: unknown) {
  const [r] = await db()
    .select()
    .from(hrPayrollAdjustment)
    .where(
      and(
        eq(hrPayrollAdjustment.companyId, ctx.companyId),
        eq(hrPayrollAdjustment.id, id.parse(value))
      )
    );
  if (!r) throw new HrError('Payroll adjustment not found.', 404);
  return r;
}
export async function caseCalculation(
  ctx: HrContext,
  c: typeof hrPayrollAdjustment.$inferSelect
) {
  const [r] = await db()
    .select()
    .from(hrPayrollAdjustmentCalculation)
    .where(
      and(
        eq(hrPayrollAdjustmentCalculation.companyId, ctx.companyId),
        eq(hrPayrollAdjustmentCalculation.caseId, c.id),
        eq(hrPayrollAdjustmentCalculation.id, c.currentCalculationId ?? '')
      )
    );
  if (!r) throw new HrError(INVALID, 409);
  const { validateFrozenCalculation } = await import('./frozen');
  return { ...r, saved: validateFrozenCalculation(c, r) };
}
export const caseFields = [
  'id',
  'companyId',
  'personId',
  'originalPayrollId',
  'lineageId',
  'kind',
  'status',
  'postingMonth',
  'scheduledPayOn',
  'currentCalculationId',
  'approvedAt',
  'approvedBy',
  'cancelledAt',
  'cancelReason',
  'version',
  'createdBy',
];
