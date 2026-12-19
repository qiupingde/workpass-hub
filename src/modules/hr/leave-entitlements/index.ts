import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { getLeaveRequests } from '../leave';
import { accrualCommand } from './accrual';
import { grantCommand } from './grants';
import { legacyCommand } from './legacy';
import { maintenanceCommand } from './maintenance';
import { EntitlementMathError } from './math';
import { receipt } from './persistence';
import {
  accountChildren,
  accountDetail,
  accountList,
  configuration,
  legacyPolicies,
  lotDetail,
  people,
} from './reads';
import {
  revocableLeave,
  revocationCommand,
  revocationDetail,
  revocationList,
} from './revocations';
import { current, HrError, key } from './shared';
import { phSources } from './sources';

async function leaveReceipt(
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
        eq(hrOperationReceipt.requestKey, key.parse(requestKey)),
        eq(hrOperationReceipt.action, 'leave.submit')
      )
    );
  if (!r || !ctx.personId)
    throw new HrError('Leave submit receipt was not found.', 404);
  const result = JSON.parse(r.resultJson) as { id: string },
    [request] = await db()
      .select()
      .from(hrLeaveRequest)
      .where(
        and(
          eq(hrLeaveRequest.companyId, ctx.companyId),
          eq(hrLeaveRequest.id, result.id),
          eq(hrLeaveRequest.personId, ctx.personId),
          eq(hrLeaveRequest.userId, ctx.userId)
        )
      );
  if (!request) throw new HrError('Leave submit receipt was not found.', 404);
  const visible = await getLeaveRequests(
    ctx,
    {
      scope: 'mine',
      id: result.id,
      page: 1,
      pageSize: 1,
    },
    rosterV2
  );
  if (!visible.items.some((i: { id: string }) => i.id === result.id))
    throw new HrError('Leave submit receipt was not found.', 404);
  await current(ctx);
  return result;
}
export async function getLeaveEntitlements(
  ctx: HrContext,
  params: Record<string, unknown> | URLSearchParams,
  rosterV2 = false
) {
  const raw =
    params instanceof URLSearchParams ? Object.fromEntries(params) : params;
  switch (raw.view ?? 'configuration') {
    case 'configuration':
      return configuration(ctx, rosterV2);
    case 'people':
      return people(ctx, raw);
    case 'accounts':
      return accountList(ctx, raw, rosterV2);
    case 'account':
      return accountDetail(ctx, raw.id, rosterV2);
    case 'lots':
    case 'ledger':
    case 'cycles':
      return accountChildren(ctx, String(raw.view), raw, rosterV2);
    case 'lot':
      return lotDetail(ctx, raw.id, rosterV2);
    case 'legacyPolicies':
      return legacyPolicies(ctx, raw, rosterV2);
    case 'phSources':
      return phSources(ctx, raw);
    case 'revocations':
      return revocationList(ctx, raw, rosterV2);
    case 'revocation':
      return revocationDetail(ctx, raw.id, rosterV2);
    case 'revocableLeave':
      return revocableLeave(ctx, raw.id, rosterV2);
    case 'receipt':
      return receipt(ctx, raw.requestKey, rosterV2);
    case 'leaveReceipt':
      return leaveReceipt(ctx, raw.requestKey, rosterV2);
    default:
      throw new HrError('Unknown leave entitlement view.');
  }
}
export async function leaveEntitlementCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  rosterV2 = false
) {
  try {
    if (['grant.preview', 'grant.confirm', 'grant.reverse'].includes(action))
      return await grantCommand(ctx, action, raw, rosterV2);
    if (['accrual.preview', 'accrual.apply'].includes(action))
      return await accrualCommand(ctx, action, raw, rosterV2);
    if (['maintenance.preview', 'maintenance.apply'].includes(action))
      return await maintenanceCommand(ctx, action, raw, rosterV2);
    if (['legacyTransfer.preview', 'legacyTransfer.confirm'].includes(action))
      return await legacyCommand(ctx, action, raw, rosterV2);
    if (
      ['revocation.request', 'revocation.review', 'revocation.cancel'].includes(
        action
      )
    )
      return await revocationCommand(ctx, action, raw, rosterV2);
    throw new HrError('Unknown leave entitlement action.');
  } catch (e) {
    if (e instanceof EntitlementMathError) throw new HrError(e.code, 409);
    throw e;
  }
}
