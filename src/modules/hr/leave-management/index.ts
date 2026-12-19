import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, HrError } from '../core';
import { guardLeaveHttpReplay } from '../leave-http-session';
import { adjustEntitlement, balances } from './balances';
import { calendar } from './calendar';
import { discoverLeaveFormats } from './capabilities';
import { configuration, configurationCommand } from './configuration';
import { leaveAttendanceConflicts } from './conflicts';
import { preview } from './preview';
import { candidateReassignLeaveTask } from './reassignment-candidate';
import { isolatedLeaveReassignmentEnabled } from './reassignment-gate';
import { candidateOwnerReassignmentHistory } from './reassignment-owner-history-candidate';
import { candidateReassignmentQueue } from './reassignment-queue-candidate';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import {
  readRosterTenantSetting,
  rosterTenantSettingEnforced,
  rosterTenantSettingGuard,
  saveRosterTenantSetting,
} from './roster-tenant-setting';
import { current, idempotencyKey, manage } from './shared';
import { previewWorkflowDraft } from './workflow-resolution';

export async function getLeaveManagement(
  ctx: HrContext,
  raw: Record<string, unknown>,
  rosterV2 = false
) {
  switch (raw.view ?? 'configuration') {
    case 'configuration': {
      const result = await configuration(ctx);
      if (
        result.policies.some(
          (policy) =>
            policy.status === 'published' &&
            policy.definition.calculation?.mode === 'roster'
        ) &&
        !(rosterV2 && isolatedRosterIntegrationEnabled())
      )
        throw new HrError(
          'Update your client to view this leave request.',
          409
        );
      await guardLeaveHttpReplay(ctx);
      return result;
    }
    case 'capabilities':
      await current(ctx);
      return discoverLeaveFormats(ctx, raw.formats);
    case 'reassignmentCandidate':
      await current(ctx);
      return { available: isolatedLeaveReassignmentEnabled() };
    case 'reassignmentQueueCandidate':
      return candidateReassignmentQueue(ctx, raw);
    case 'reassignmentOwnerHistoryCandidate':
      return candidateOwnerReassignmentHistory(ctx, raw.requestId);
    case 'rosterFeature':
      await current(ctx);
      assertPermission(ctx, 'leave.manage');
      if (!rosterTenantSettingEnforced()) {
        await guardLeaveHttpReplay(ctx);
        return { enabled: false, version: 0, available: false };
      }
      const rosterSetting = await readRosterTenantSetting(ctx);
      await guardLeaveHttpReplay(
        ctx,
        rosterTenantSettingGuard(ctx, rosterSetting)
      );
      return { ...rosterSetting, available: true };
    case 'balances':
      return balances(ctx, raw, rosterV2);
    case 'adjustmentReceipt': {
      await manage(ctx, true);
      const key = idempotencyKey.parse(raw.requestKey);
      const [receipt] = await db()
        .select({ result: hrOperationReceipt.resultJson })
        .from(hrOperationReceipt)
        .where(
          and(
            eq(hrOperationReceipt.companyId, ctx.companyId),
            eq(hrOperationReceipt.actorId, ctx.userId),
            eq(hrOperationReceipt.action, 'entitlement.adjust'),
            eq(hrOperationReceipt.requestKey, key)
          )
        );
      if (!receipt) throw new HrError('Adjustment receipt not found.', 404);
      await manage(ctx, true);
      await guardLeaveHttpReplay(ctx);
      return JSON.parse(receipt.result) as { id: string };
    }
    case 'calendar':
      return calendar(ctx, raw, rosterV2);
    case 'conflicts':
      return leaveAttendanceConflicts(ctx, raw);
    case 'preview': {
      const { companyId: _company, view: _view, ...input } = raw;
      return preview(ctx, input, rosterV2);
    }
    default:
      throw new HrError('Unknown leave management view.');
  }
}
export function leaveManagementCommand(
  ctx: HrContext,
  action: 'workflow.preview',
  data: unknown,
  rosterV2?: boolean
): Promise<import('@/config/hr/leave-management').LeaveWorkflowPreview>;
export function leaveManagementCommand(
  ctx: HrContext,
  action: string,
  data: unknown,
  rosterV2?: boolean
): Promise<{ id: string }>;
export async function leaveManagementCommand(
  ctx: HrContext,
  action: string,
  data: unknown,
  rosterV2 = false
) {
  if (action === 'leave.reassign.candidate') {
    if (!isolatedLeaveReassignmentEnabled())
      throw new HrError('Leave reassignment is not available.', 404);
    return candidateReassignLeaveTask(ctx, data);
  }
  if (action === 'rosterFeature.save') {
    if (!rosterTenantSettingEnforced())
      throw new HrError('Roster leave settings are not available.', 404);
    return { id: ctx.companyId, ...(await saveRosterTenantSetting(ctx, data)) };
  }
  if (action === 'workflow.preview') return previewWorkflowDraft(ctx, data);
  return action === 'entitlement.adjust'
    ? adjustEntitlement(ctx, data, rosterV2)
    : configurationCommand(ctx, action, data);
}
export { configuration, preview, balances, calendar };
