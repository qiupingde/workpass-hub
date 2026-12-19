import { z } from 'zod';

import type { PayrollContext } from './use-payroll';

export const cancelBatchSchema = z
  .object({
    id: z.string().min(1).max(100),
    version: z.number().int().positive(),
    reason: z.string().trim().min(1).max(2000),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();
export type BatchCancelRequest = z.infer<typeof cancelBatchSchema>;
const envelope = z
  .object({
    version: z.literal(1),
    origin: z.string(),
    userId: z.string(),
    companyId: z.string(),
    data: cancelBatchSchema,
  })
  .strict();
const key = (origin: string, ctx: PayrollContext) =>
  `workpass-payroll-batch-cancel:${encodeURIComponent(origin)}:${encodeURIComponent(ctx.userId)}:${encodeURIComponent(ctx.companyId)}`;
export function readBatchCancel(
  storage: Storage,
  origin: string,
  ctx: PayrollContext
): BatchCancelRequest | null {
  const raw = storage.getItem(key(origin, ctx));
  if (!raw) return null;
  if (raw.length > 16384) throw new Error('Invalid cancellation recovery');
  const value = envelope.parse(JSON.parse(raw));
  if (
    value.origin !== origin ||
    value.userId !== ctx.userId ||
    value.companyId !== ctx.companyId
  )
    throw new Error('Cancellation recovery identity mismatch');
  return value.data;
}
export function writeBatchCancel(
  storage: Storage,
  origin: string,
  ctx: PayrollContext,
  data: BatchCancelRequest
) {
  const name = key(origin, ctx);
  if (storage.getItem(name) !== null)
    throw new Error('Unresolved cancellation');
  const value = JSON.stringify({
    version: 1,
    origin,
    userId: ctx.userId,
    companyId: ctx.companyId,
    data: cancelBatchSchema.parse(data),
  });
  storage.setItem(name, value);
  if (storage.getItem(name) !== value)
    throw new Error('Cancellation recovery unavailable');
}
export function verifyBatchCancel(
  storage: Storage,
  origin: string,
  ctx: PayrollContext,
  expected: BatchCancelRequest
) {
  const actual = readBatchCancel(storage, origin, ctx);
  if (!actual || JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error('Cancellation recovery changed');
}
export function clearBatchCancel(
  storage: Storage,
  origin: string,
  ctx: PayrollContext,
  expected: BatchCancelRequest
) {
  verifyBatchCancel(storage, origin, ctx, expected);
  const name = key(origin, ctx);
  storage.removeItem(name);
  if (storage.getItem(name) !== null)
    throw new Error('Cancellation recovery could not be cleared');
}
