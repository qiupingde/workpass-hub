import { z } from 'zod';

import type { PayrollSettlementIntent } from '@/config/hr/payroll-settlement';
import { teamTranslationsSchema } from '@/lib/hr-team-translations';

import {
  cents,
  date,
  fingerprint,
  id,
  key,
  limits,
  month,
  note,
  reason,
  version,
} from './shared';

const interval = z
  .object({
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
  })
  .strict()
  .refine((v) => v.startMinute < v.endMinute);
export const intentSchema = z
  .object({
    personId: id,
    period: month,
    timeSelection: z.literal('all_approved_in_period'),
    quantityStatementIds: z.array(id).max(64),
    claimRequestIds: z.array(id).max(5).optional(),
    absenceDays: z
      .array(
        z
          .object({
            date,
            intervals: z.array(interval).min(1).max(limits.maxAbsenceIntervals),
            employeeExplanation: reason,
            managementReason: reason,
          })
          .strict()
      )
      .max(31),
    manualLines: z
      .array(
        z
          .object({
            key: id,
            kind: z.enum([
              'bonus',
              'reimbursement',
              'other_earning',
              'other_deduction',
            ]),
            label: z.string().trim().min(1).max(200),
            labelTranslations: teamTranslationsSchema.optional(),
            amountCents: cents,
            employeeExplanation: reason,
            managementReason: reason,
          })
          .strict()
      )
      .max(limits.maxManualLines),
    employeeNote: note,
    managementNote: note,
  })
  .strict()
  .superRefine((v, c) => {
    if (
      v.claimRequestIds &&
      new Set(v.claimRequestIds).size !== v.claimRequestIds.length
    )
      c.addIssue({ code: 'custom', message: 'Duplicate claim sources.' });
    if (new Set(v.quantityStatementIds).size !== v.quantityStatementIds.length)
      c.addIssue({ code: 'custom', message: 'Duplicate quantity statements.' });
    if (new Set(v.manualLines.map((l) => l.key)).size !== v.manualLines.length)
      c.addIssue({
        code: 'custom',
        message: 'Duplicate payroll manual line keys.',
      });
    if (
      new Set(v.absenceDays.map((l) => l.date)).size !== v.absenceDays.length ||
      v.absenceDays.reduce((n, d) => n + d.intervals.length, 0) >
        limits.maxAbsenceIntervals ||
      v.absenceDays.some((d) => d.date.slice(0, 7) !== v.period)
    )
      c.addIssue({
        code: 'custom',
        message:
          'Absence coverage must be bounded and inside the payroll period.',
      });
  });
export function parseIntent(raw: unknown): PayrollSettlementIntent {
  const v = intentSchema.parse(raw);
  return {
    ...v,
    quantityStatementIds: [...v.quantityStatementIds].sort(),
    ...(v.claimRequestIds
      ? { claimRequestIds: [...v.claimRequestIds].sort() }
      : {}),
    absenceDays: [...v.absenceDays]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        intervals: [...d.intervals].sort(
          (a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute
        ),
      })),
    manualLines: [...v.manualLines].sort((a, b) => a.key.localeCompare(b.key)),
  };
}
export const previewSchema = z
  .object({
    intent: intentSchema,
    payrollId: id.optional(),
    expectedVersion: version.optional(),
    expectedSourceFingerprint: fingerprint.optional(),
    linePage: z.number().int().min(1).max(100000).optional(),
    sourcePage: z.number().int().min(1).max(100000).optional(),
    pageSize: z.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((v) => !!v.payrollId === !!v.expectedVersion);
export const createSchema = z
  .object({
    intent: intentSchema,
    expectedSourceFingerprint: fingerprint,
    expectedIntentFingerprint: fingerprint,
    idempotencyKey: key,
  })
  .strict();
export const refreshSchema = createSchema.extend({ id, version });
export const approveSchema = z
  .object({
    id,
    version,
    calculationId: id,
    expectedSourceFingerprint: fingerprint,
    reason,
    idempotencyKey: key,
  })
  .strict();
export const identitySchema = z
  .object({ id, version, reason, idempotencyKey: key })
  .strict();
