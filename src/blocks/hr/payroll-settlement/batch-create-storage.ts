import { z } from 'zod';

import {
  batchCreateSchema,
  type BatchCreateRequest,
} from './batch-create-model';
import type { PayrollContext } from './use-payroll';

const envelope = z
  .object({
    version: z.literal(1),
    origin: z.string(),
    userId: z.string(),
    companyId: z.string(),
    data: batchCreateSchema,
  })
  .strict();
const storageKey = (origin: string, ctx: PayrollContext) =>
  `workpass-payroll-batch-create:${encodeURIComponent(origin)}:${encodeURIComponent(ctx.userId)}:${encodeURIComponent(ctx.companyId)}`;
export function readBatchCreate(
  storage: Storage,
  origin: string,
  ctx: PayrollContext
): BatchCreateRequest | null {
  const raw = storage.getItem(storageKey(origin, ctx));
  if (!raw) return null;
  if (raw.length > 32768) throw new Error('Invalid recovery record');
  const parsed = envelope.parse(JSON.parse(raw));
  if (
    parsed.origin !== origin ||
    parsed.userId !== ctx.userId ||
    parsed.companyId !== ctx.companyId
  )
    throw new Error('Recovery identity mismatch');
  return parsed.data;
}
export function writeBatchCreate(
  storage: Storage,
  origin: string,
  ctx: PayrollContext,
  data: BatchCreateRequest
) {
  const saved = JSON.stringify({
    version: 1,
    origin,
    userId: ctx.userId,
    companyId: ctx.companyId,
    data: batchCreateSchema.parse(data),
  });
  const key = storageKey(origin, ctx);
  if (storage.getItem(key) !== null)
    throw new Error('Unresolved batch request');
  storage.setItem(key, saved);
  if (storage.getItem(key) !== saved)
    throw new Error('Recovery storage unavailable');
}
export function verifyBatchCreate(
  storage: Storage,
  origin: string,
  ctx: PayrollContext,
  expected: BatchCreateRequest
) {
  const actual = readBatchCreate(storage, origin, ctx);
  if (!actual || JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error('Recovery record changed');
}
export function clearBatchCreate(
  storage: Storage,
  origin: string,
  ctx: PayrollContext,
  expected: BatchCreateRequest
) {
  verifyBatchCreate(storage, origin, ctx, expected);
  storage.removeItem(storageKey(origin, ctx));
  if (storage.getItem(storageKey(origin, ctx)) !== null)
    throw new Error('Recovery record could not be cleared');
}
