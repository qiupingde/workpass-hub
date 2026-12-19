import { z } from 'zod';

const comparisonSchema = z.object({
  rows: z
    .array(
      z.object({
        line: z.number().int().min(2).max(501),
        result: z.enum(['matched', 'mismatch', 'duplicate']),
      })
    )
    .min(1)
    .max(500),
  matchedCount: z.number().int().nonnegative().safe(),
  expectedCount: z.number().int().positive().safe(),
  missingCount: z.number().int().nonnegative().safe(),
});

export function validBankComparison(value: unknown, batchItemCount: number) {
  if (!Number.isSafeInteger(batchItemCount) || batchItemCount < 1) return null;
  const parsed = comparisonSchema.safeParse(value);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (
    data.expectedCount !== batchItemCount ||
    data.matchedCount > data.expectedCount ||
    data.missingCount !== data.expectedCount - data.matchedCount ||
    data.matchedCount !==
      data.rows.filter((row) => row.result === 'matched').length ||
    data.rows.some((row, index) => row.line !== index + 2)
  )
    return null;
  return data;
}

const referenceSchema = z.object({
  rows: z
    .array(
      z.object({
        reference: z.string().min(1).max(128),
        employeeName: z.string().min(1).max(1000),
        accountMasked: z.string().regex(/^\*{4}\d{0,4}$/),
        amountCents: z.number().int().positive().safe(),
      })
    )
    .min(1)
    .max(500),
});

export function validBankReferences(
  value: unknown,
  itemCount: number,
  totalCents: number
) {
  if (
    !Number.isSafeInteger(itemCount) ||
    itemCount < 1 ||
    !Number.isSafeInteger(totalCents) ||
    totalCents < 1
  )
    return null;
  const parsed = referenceSchema.safeParse(value);
  if (!parsed.success || parsed.data.rows.length !== itemCount) return null;
  const rows = parsed.data.rows;
  if (new Set(rows.map((row) => row.reference)).size !== rows.length)
    return null;
  const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
  return Number.isSafeInteger(total) && total === totalCents ? rows : null;
}
