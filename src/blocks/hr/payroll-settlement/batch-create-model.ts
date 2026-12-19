import { z } from 'zod';

import type { PayrollWindowInput } from '@/config/hr/payroll-windows';

import type { BatchPreviewPerson, BatchPreviewRow } from './batch-preview';

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const batchCreateSchema = z
  .object({
    window: z
      .object({
        kind: z.literal('regular'),
        startOn: z.iso.date(),
        endOn: z.iso.date(),
        postingMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        scheduledPayOn: z.iso.date(),
        fixedAllowancePosting: z.literal('month_end'),
      })
      .strict(),
    confirmedMonthEnd: z.literal(true),
    items: z
      .array(
        z
          .object({
            personId: z.string().min(1).max(100),
            sourceFingerprint: fingerprint,
            intentFingerprint: fingerprint,
            acknowledgePending: z.boolean(),
          })
          .strict()
      )
      .min(1)
      .max(10),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict()
  .refine(
    (data) =>
      new Set(data.items.map((item) => item.personId)).size ===
      data.items.length
  );
export type BatchCreateRequest = z.infer<typeof batchCreateSchema>;
export type BatchCreateDraft = Omit<BatchCreateRequest, 'idempotencyKey'>;

/** Prepare only a complete current preview; individual pending time needs its own acknowledgment. */
export function batchCreateDraft(
  window: PayrollWindowInput,
  people: BatchPreviewPerson[],
  rows: BatchPreviewRow[],
  acknowledged: Record<string, boolean>,
  confirmed: boolean
): BatchCreateDraft | null {
  if (
    !confirmed ||
    people.length < 1 ||
    people.length > 10 ||
    rows.length !== people.length ||
    new Set(people.map((p) => p.personId)).size !== people.length
  )
    return null;
  const items = [];
  for (const person of people) {
    const matches = rows.filter(
      (row) => row.person.personId === person.personId
    );
    if (matches.length !== 1 || matches[0].state !== 'checked') return null;
    const value = matches[0].value,
      time = value.unapprovedTime;
    if (
      value.status !== 'ready' ||
      value.representation !== 'payroll_windows_v2' ||
      value.sourceCurrent !== true ||
      !value.canCreate ||
      value.personId !== person.personId ||
      !time ||
      value.period.startOn !== window.startOn ||
      value.period.endOn !== window.endOn ||
      value.period.postingMonth !== window.postingMonth ||
      value.period.scheduledPayOn !== window.scheduledPayOn ||
      value.period.fixedAllowancePosting !== window.fixedAllowancePosting
    )
      return null;
    const count = time.draft + time.submitted + time.rejected + time.other;
    if (
      ![time.draft, time.submitted, time.rejected, time.other].every(
        (n) => Number.isSafeInteger(n) && n >= 0
      ) ||
      !Number.isSafeInteger(count) ||
      (count > 0 && !acknowledged[person.personId])
    )
      return null;
    items.push({
      personId: person.personId,
      sourceFingerprint: value.sourceFingerprint,
      intentFingerprint: value.intentFingerprint,
      acknowledgePending: count > 0 && acknowledged[person.personId] === true,
    });
  }
  const parsed = batchCreateSchema.safeParse({
    window,
    confirmedMonthEnd: true,
    items,
    idempotencyKey: 'validation-key',
  });
  if (!parsed.success) return null;
  const { idempotencyKey: _, ...draft } = parsed.data;
  return draft;
}
