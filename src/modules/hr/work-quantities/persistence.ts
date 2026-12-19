import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import type { WorkQuantityMutationResult } from '@/config/hr/work-quantities';
import { getUuid } from '@/lib/hash';

import { auditLogValues, permissionGuard } from '../core';
import { stable } from '../operations/write';
import { receiptAccess } from './access';
import { current, HrError, key } from './shared';

export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
): Promise<WorkQuantityMutationResult | undefined> {
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key.parse(data.idempotencyKey))
      )
    );
  if (!r) return undefined;
  if (
    r.actorId !== ctx.userId ||
    r.action !== `work_quantity.${action}` ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = JSON.parse(r.resultJson) as WorkQuantityMutationResult;
  await receiptAccess(ctx, action, result.id);
  return result;
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: WorkQuantityMutationResult,
  build: (q: any) => AtomicStep[],
  personId?: string
) {
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key.parse(data.idempotencyKey),
        action: `work_quantity.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'workQuantity',
          entityId: result.id,
          personId,
          action: `work_quantity.${action}`,
          after: { id: result.id, version: result.version },
          reason: typeof data.reason === 'string' ? data.reason : '',
          sensitivity: 'work_quantity',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previous(ctx, action, data);
    if (replay) return replay;
    throw error;
  }
  return result;
}
export async function receipt(ctx: HrContext, requestKey: unknown) {
  await current(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, key.parse(requestKey))
      )
    );
  if (!r || !r.action.startsWith('work_quantity.'))
    return { found: false as const };
  const result = JSON.parse(r.resultJson) as WorkQuantityMutationResult;
  await receiptAccess(ctx, r.action.slice('work_quantity.'.length), result.id);
  return { found: true as const, result };
}
