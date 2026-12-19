import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrPersonalHolidayObservance as records } from '@/config/db/hr-holiday-observance-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HolidayMutationResult } from '@/config/hr/holiday-observances';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, permissionGuard } from '../core';
import { stable } from '../operations/write';
import { current, HrError, key, manager } from './shared';

async function accessible(ctx: HrContext, result: HolidayMutationResult) {
  await manager(ctx);
  const [row] = await db()
    .select({ id: records.id })
    .from(records)
    .where(
      and(eq(records.companyId, ctx.companyId), eq(records.id, result.id))
    );
  if (!row) throw new HrError('Personal holiday receipt not found.', 404);
  await current(ctx);
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
) {
  const [row] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key.parse(data.idempotencyKey))
      )
    );
  if (!row) return undefined;
  if (
    row.actorId !== ctx.userId ||
    row.action !== `holiday.${action}` ||
    row.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = JSON.parse(row.resultJson) as HolidayMutationResult;
  await accessible(ctx, result);
  return result;
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: HolidayMutationResult,
  personId: string,
  build: (q: ReturnType<typeof db>) => AtomicStep[]
) {
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key.parse(data.idempotencyKey),
        action: `holiday.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'holidayObservance',
          entityId: result.id,
          personId,
          action: `holiday.${action}`,
          sensitivity: 'holiday',
          reason: String(data.reason ?? data.managementReason ?? ''),
          after: result,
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
  const [row] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, key.parse(requestKey))
      )
    );
  if (!row?.action.startsWith('holiday.observance.'))
    throw new HrError('Personal holiday receipt not found.', 404);
  const result = JSON.parse(row.resultJson) as HolidayMutationResult;
  await accessible(ctx, result);
  return result;
}
