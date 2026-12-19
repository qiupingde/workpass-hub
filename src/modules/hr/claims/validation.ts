import { claimToday } from '@/lib/hr-claim-date';
import { z } from 'zod';

import type { PublishedText } from '@/lib/configured-text/core';

import { ClaimError, type Draft, type Policy } from './types';

const cents = z.number().int().min(0).max(1_000_000_000);
export const id = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9_.:-]+$/);
export const version = z.number().int().positive();
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const date = new Date(v + 'T00:00:00Z');
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === v
    );
  }).refine(value => value <= claimToday(), 'FUTURE_EXPENSE_DATE');
const currency = z.string().regex(/^[A-Z]{3}$/);
const limit = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('unset') }).strict(),
  z.object({ mode: z.literal('unlimited') }).strict(),
  z.object({ mode: z.literal('limited'), cents }).strict(),
]);
export const policySchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    nameText: z
      .custom<PublishedText>(
        (value) =>
          value !== null && typeof value === 'object' && !Array.isArray(value)
      )
      .optional(),
    instructionsText: z
      .custom<PublishedText>(
        (value) =>
          value !== null && typeof value === 'object' && !Array.isArray(value)
      )
      .optional(),
    currency,
    perClaim: limit,
    monthly: limit,
    yearly: limit,
    prorate: z.boolean(),
    receiptRequired: z.boolean(),
    mode: z.enum(['receipt', 'mileage']),
    mileageRateCentsPerKm: cents.optional(),
  })
  .strict()
  .superRefine((p, c) => {
    if (
      p.mode === 'mileage' &&
      (!p.mileageRateCentsPerKm || p.mileageRateCentsPerKm <= 0)
    )
      c.addIssue({ code: 'custom', message: 'MILEAGE_RATE_REQUIRED' });
  });
export const draftSchema = z
  .object({
    receipts: z
      .array(
        z
          .object({
            occurredOn: day,
            merchant: z.string().trim().min(1).max(160),
            receiptNumber: z.string().trim().max(100),
            originalCurrency: currency,
            originalCents: cents.refine((v) => v > 0),
            entryMode: z.enum(['manual', 'ocr_confirmed']),
            ocrSuggestionId: id.optional(),
            confirmedFields: z.boolean(),
            fx: z
              .object({
                numerator: z.number().int().positive().max(1_000_000_000),
                denominator: z.number().int().positive().max(1_000_000_000),
                confirmed: z.boolean(),
                reference: z.string().trim().min(1).max(160),
              })
              .strict()
              .optional(),
            attachmentIds: z.array(id).max(5),
          })
          .strict()
      )
      .max(10),
    purpose: z.string().trim().min(1).max(500),
    mileage: z
      .object({
        meters: z.number().int().positive().max(10_000_000),
        occurredOn: day,
        route: z.string().trim().min(1).max(300),
      })
      .strict()
      .optional(),
    duplicateAcknowledgment: z.string().trim().min(5).max(300).optional(),
  })
  .strict();
function exactMoney(n: bigint, d: bigint) {
  const r = (n + d / 2n) / d;
  if (r <= 0n || r > 1_000_000_000n)
    throw new ClaimError('AMOUNT_OUT_OF_RANGE');
  return Number(r);
}
export function calculate(policy: Policy, raw: Draft, final = true) {
  const draft = draftSchema.parse(raw);
  const numbers = new Set<string>();
  const exactReceipts = new Set<string>();
  const attachmentIds = new Set<string>();
  for (const receipt of draft.receipts) {
    const merchant = receipt.merchant.trim().toLocaleLowerCase('en');
    const number = receipt.receiptNumber.trim().toLocaleLowerCase('en');
    const numberKey = JSON.stringify([merchant, number]);
    const exactKey = JSON.stringify([
      merchant,
      number,
      receipt.occurredOn,
      receipt.originalCurrency,
      receipt.originalCents,
    ]);
    if ((number && numbers.has(numberKey)) || exactReceipts.has(exactKey))
      throw new ClaimError('DUPLICATE_RECEIPT_IN_DRAFT');
    if (number) numbers.add(numberKey);
    exactReceipts.add(exactKey);
    for (const attachmentId of receipt.attachmentIds) {
      if (attachmentIds.has(attachmentId))
        throw new ClaimError('RECEIPT_ATTACHMENT_DUPLICATE');
      attachmentIds.add(attachmentId);
    }
  }
  let total = 0;
  let dates: string[] = [];
  if (policy.mode === 'mileage') {
    if (!draft.mileage || draft.receipts.length)
      throw new ClaimError('MILEAGE_INPUT_REQUIRED');
    total = exactMoney(
      BigInt(draft.mileage.meters) * BigInt(policy.mileageRateCentsPerKm!),
      1000n
    );
    dates = [draft.mileage.occurredOn];
  } else {
    if (draft.mileage || !draft.receipts.length)
      throw new ClaimError('RECEIPT_INPUT_REQUIRED');
    for (const r of draft.receipts) {
      if (!r.confirmedFields)
        throw new ClaimError('RECEIPT_CONFIRMATION_REQUIRED');
      if (r.entryMode === 'ocr_confirmed' && !r.ocrSuggestionId)
        throw new ClaimError('OCR_SUGGESTION_REQUIRED');
      if (r.entryMode === 'manual' && r.ocrSuggestionId)
        throw new ClaimError('MANUAL_OCR_PROVENANCE_INVALID');
      if (r.originalCurrency !== policy.currency) {
        if (!r.fx?.confirmed) throw new ClaimError('FX_CONFIRMATION_REQUIRED');
        total += exactMoney(
          BigInt(r.originalCents) * BigInt(r.fx.numerator),
          BigInt(r.fx.denominator)
        );
      } else {
        if (r.fx) throw new ClaimError('UNNECESSARY_FX');
        total += r.originalCents;
      }
      if (final && policy.receiptRequired && !r.attachmentIds.length)
        throw new ClaimError('RECEIPT_ATTACHMENT_REQUIRED');
      dates.push(r.occurredOn);
    }
  }
  if (!Number.isSafeInteger(total) || total > 1_000_000_000)
    throw new ClaimError('AMOUNT_OUT_OF_RANGE');
  const months = new Set(dates.map((d) => d.slice(0, 7)));
  if (months.size !== 1) throw new ClaimError('SPLIT_CLAIM_BY_MONTH');
  if (
    policy.perClaim.mode === 'unset' ||
    policy.monthly.mode === 'unset' ||
    policy.yearly.mode === 'unset'
  )
    throw new ClaimError('POLICY_LIMIT_UNCONFIGURED');
  if (policy.perClaim.mode === 'limited' && total > policy.perClaim.cents)
    throw new ClaimError('PER_CLAIM_LIMIT_EXCEEDED');
  return { draft, total, bucketMonth: [...months][0], dates };
}
export function proratedLimit(
  amount: number,
  bucket: string,
  eligibleFrom: string,
  eligibleTo: string | null
) {
  const year = Number(bucket.slice(0, 4));
  const month = bucket.length === 7 ? Number(bucket.slice(5, 7)) : null;
  const start = Date.UTC(year, month ? month - 1 : 0, 1);
  const end = Date.UTC(year, month ? month : 12, 1) - 86_400_000;
  const from = Math.max(start, Date.parse(eligibleFrom + 'T00:00:00Z'));
  const to = Math.min(
    end,
    eligibleTo ? Date.parse(eligibleTo + 'T00:00:00Z') : end
  );
  const days = Math.max(0, Math.floor((to - from) / 86_400_000) + 1);
  const total = Math.floor((end - start) / 86_400_000) + 1;
  return Number((BigInt(amount) * BigInt(days)) / BigInt(total));
}
