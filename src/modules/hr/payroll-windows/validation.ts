import { z } from 'zod';

import type { PayrollSettlementIntent } from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowInput,
  PayrollWindowsIntent,
} from '@/config/hr/payroll-windows';

import {
  date,
  dates,
  fingerprint,
  id,
  key,
  limits,
  month,
  version,
} from '../payroll-settlement/shared';
import { intentSchema } from '../payroll-settlement/validation';

export const windowSchema = z
  .object({
    kind: z.literal('regular'),
    startOn: date,
    endOn: date,
    postingMonth: month,
    scheduledPayOn: date,
    fixedAllowancePosting: z.literal('month_end'),
  })
  .strict()
  .superRefine((v, c) => {
    const span =
      Date.parse(`${v.endOn}T00:00:00Z`) - Date.parse(`${v.startOn}T00:00:00Z`);
    if (!Number.isFinite(span) || span < 0 || span > 30 * 86400000)
      c.addIssue({
        code: 'custom',
        message: 'A payroll window must contain between 1 and 31 actual dates.',
      });
  });

const { period: _period, ...intentFields } = intentSchema.shape;
export const windowIntentSchema = z
  .object({
    ...intentFields,
    window: windowSchema,
  })
  .strict()
  .superRefine((v, c) => {
    if (new Set(v.quantityStatementIds).size !== v.quantityStatementIds.length)
      c.addIssue({ code: 'custom', message: 'Duplicate quantity statements.' });
    if (new Set(v.manualLines.map((l) => l.key)).size !== v.manualLines.length)
      c.addIssue({
        code: 'custom',
        message: 'Duplicate payroll manual line keys.',
      });
    if (
      new Set(v.absenceDays.map((d) => d.date)).size !== v.absenceDays.length ||
      v.absenceDays.reduce((n, d) => n + d.intervals.length, 0) >
        limits.maxAbsenceIntervals ||
      v.absenceDays.some(
        (d) => d.date < v.window.startOn || d.date > v.window.endOn
      )
    )
      c.addIssue({
        code: 'custom',
        message:
          'Absence coverage must be bounded and inside the payroll window.',
      });
  });

export function parseWindowIntent(raw: unknown): PayrollWindowsIntent {
  const value = windowIntentSchema.parse(raw);
  return {
    ...value,
    quantityStatementIds: [...value.quantityStatementIds].sort(),
    absenceDays: [...value.absenceDays]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        intervals: [...d.intervals].sort(
          (a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute
        ),
      })),
    manualLines: [...value.manualLines].sort((a, b) =>
      a.key.localeCompare(b.key)
    ),
  };
}

/** The posting month remains only an internal compatibility field; options.window sets all source bounds. */
export function sourceIntent(
  intent: PayrollWindowsIntent
): PayrollSettlementIntent {
  const { window, ...rest } = intent;
  return { ...rest, period: window.postingMonth };
}

export function naturalMonths(
  window: Pick<PayrollWindowInput, 'startOn' | 'endOn'>
) {
  return [
    ...new Set(dates(window.startOn, window.endOn).map((d) => d.slice(0, 7))),
  ];
}

export const windowPreviewSchema = z
  .object({
    intent: windowIntentSchema,
    payrollId: id.optional(),
    expectedVersion: version.optional(),
    expectedSourceFingerprint: fingerprint.optional(),
    linePage: z.number().int().min(1).max(100000).optional(),
    sourcePage: z.number().int().min(1).max(100000).optional(),
    deferredPage: z.number().int().min(1).max(100000).optional(),
    pageSize: z.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((v) => !!v.payrollId === !!v.expectedVersion);

export const windowCreateSchema = z
  .object({
    intent: windowIntentSchema,
    expectedSourceFingerprint: fingerprint,
    expectedIntentFingerprint: fingerprint,
    idempotencyKey: key,
  })
  .strict();
export const windowRefreshSchema = windowCreateSchema.extend({ id, version });
