import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import type { WorkLimitMutationResult } from '@/config/hr/work-limits';
import { getUuid } from '@/lib/hash';

import { auditLogValues, HrError, permissionGuard } from '../core';
import { stable } from '../operations/write';
import { receiptAccess } from './access';
import { current, key } from './shared';

export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
): Promise<WorkLimitMutationResult | undefined> {
  const requestKey = key.parse(data.idempotencyKey);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, requestKey)
      )
    );
  if (!r) return undefined;
  if (
    r.actorId !== ctx.userId ||
    r.action !== `work_limit.${action}` ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = JSON.parse(r.resultJson) as WorkLimitMutationResult;
  await receiptAccess(ctx, action, result.id);
  return result;
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: WorkLimitMutationResult,
  build: (q: any) => AtomicStep[]
): Promise<WorkLimitMutationResult> {
  // Callers already attempted the cheap preflight receipt read. The unique
  // receipt insert below resolves an intervening replay race; catch re-reads
  // the committed payload with current access checks. No second pre-read is
  // needed and no business write can escape that atomic insert.
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key.parse(data.idempotencyKey),
        action: `work_limit.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'workLimit',
          entityId: result.id,
          action: `work_limit.${action}`,
          after: { id: result.id, version: result.version },
          reason: typeof data.reason === 'string' ? data.reason : '',
          sensitivity: 'work_limit',
        })
      ),
    ]);
  } catch (error) {
    const committed = await previous(ctx, action, data);
    if (committed) return committed;
    throw error;
  }
  return result;
}
