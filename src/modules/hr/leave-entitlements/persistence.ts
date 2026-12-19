import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import {
  hrLeaveEntitlementAccount as accounts,
  hrLeaveEntitlementLot as lots,
  hrLeaveRevocation as revocations,
} from '@/config/db/hr-leave-entitlement-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { EntitlementMutationResult } from '@/config/hr/leave-entitlements';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, permissionGuard } from '../core';
import { stable } from '../operations/write';
import {
  entitlementSessionGuard,
  guardEntitlementHttpSession,
} from './http-session';
import {
  accountPolicy,
  accountRow,
  canManage,
  current,
  HrError,
  key,
  readPerson,
} from './shared';

async function receiptAccess(
  ctx: HrContext,
  action: string,
  result: EntitlementMutationResult
) {
  await current(ctx);
  const table = action.startsWith('revocation.')
    ? revocations
    : action.startsWith('grant.')
      ? lots
      : accounts;
  const [row] = await db()
    .select()
    .from(table)
    .where(and(eq(table.companyId, ctx.companyId), eq(table.id, result.id)));
  if (!row) throw new HrError('Entitlement receipt not found.', 404);
  if (action.startsWith('revocation.')) readPerson(ctx, row.personId);
  else if (!canManage(ctx) && !action.startsWith('accrual.'))
    throw new HrError('Entitlement receipt not found.', 404);
  else readPerson(ctx, row.personId);
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  rosterV2?: boolean
) {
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
    r.action !== `leave_entitlement.${action}` ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = JSON.parse(r.resultJson) as EntitlementMutationResult;
  await receiptAccess(ctx, action, result);
  if (rosterV2 !== undefined) await receiptMode(ctx, action, result, rosterV2);
  await guardEntitlementHttpSession(ctx);
  return result;
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: EntitlementMutationResult,
  build: (q: any) => AtomicStep[],
  personId: string,
  rosterV2?: boolean
) {
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      entitlementSessionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key.parse(data.idempotencyKey),
        action: `leave_entitlement.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'leaveEntitlement',
          entityId: result.id,
          personId,
          action: `leave_entitlement.${action}`,
          reason: typeof data.reason === 'string' ? data.reason : '',
          after: { id: result.id, version: result.version },
          sensitivity: 'leave',
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, action, data, rosterV2);
    if (replay) return replay;
    throw e;
  }
  return result;
}
async function receiptMode(
  ctx: HrContext,
  action: string,
  result: EntitlementMutationResult,
  rosterV2: boolean
) {
  if (action.startsWith('revocation.')) {
    const { checkRevocationReplay } = await import('./revocations');
    await checkRevocationReplay(ctx, result.id, rosterV2);
  } else if (action.startsWith('grant.')) {
    const [lot] = await db()
      .select()
      .from(lots)
      .where(and(eq(lots.companyId, ctx.companyId), eq(lots.id, result.id)))
      .limit(1);
    if (!lot) throw new HrError('Entitlement receipt not found.', 404);
    await accountPolicy(
      ctx,
      await accountRow(ctx, lot.accountId),
      rosterV2,
      true
    );
  } else {
    await accountPolicy(ctx, await accountRow(ctx, result.id), rosterV2, true);
  }
}
export async function receipt(
  ctx: HrContext,
  requestKey: unknown,
  rosterV2 = false
) {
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
  if (!r?.action.startsWith('leave_entitlement.'))
    throw new HrError('Entitlement receipt not found.', 404);
  const result = JSON.parse(r.resultJson) as EntitlementMutationResult;
  await receiptAccess(ctx, r.action.slice('leave_entitlement.'.length), result);
  const action = r.action.slice('leave_entitlement.'.length);
  await receiptMode(ctx, action, result, rosterV2);
  await guardEntitlementHttpSession(ctx);
  return result;
}
