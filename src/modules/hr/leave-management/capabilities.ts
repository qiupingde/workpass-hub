import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrLeaveEntitlementAccount } from '@/config/db/hr-leave-entitlement-schema';
import {
  hrLeaveManagedRequest,
  hrLeavePolicy,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError, requireActivePerson } from '../core';
import { configuration } from './configuration';
import { isolatedRosterIntegrationEnabled } from './roster-integration-gate';
import {
  readRosterTenantSetting,
  rosterTenantSettingEnforced,
} from './roster-tenant-setting';
import { leaveReadCondition } from './scope';
import { canManage, current } from './shared';

/** Discovery only: a client declaration never grants access or enables roster. */
export function negotiateLeaveFormats(value: unknown) {
  if (value !== undefined && (typeof value !== 'string' || value.length > 256))
    throw new HrError('Invalid leave client formats.', 400);
  const requested =
    value === undefined ? ['fixed-v1'] : (value as string).split(',');
  if (
    !requested.length ||
    requested.length > 16 ||
    requested.some((v) => !/^[a-z0-9][a-z0-9-]{0,31}$/.test(v)) ||
    new Set(requested).size !== requested.length
  )
    throw new HrError('Invalid leave client formats.', 400);
  const supportedFormats = ['fixed-v1'] as const;
  return {
    supportedFormats,
    selectedFormat: requested.includes('fixed-v1') ? 'fixed-v1' : null,
    roster: { read: false, submit: false },
  };
}

/** Test-only discovery. This is advisory, never a grant to a read or write. */
export async function discoverLeaveFormats(ctx: HrContext, value: unknown) {
  const legacy = negotiateLeaveFormats(value);
  await current(ctx);
  if (!isolatedRosterIntegrationEnabled()) return legacy;
  const config = await configuration(ctx);
  let activeSelf = false;
  if (
    ctx.personId &&
    ctx.permissions.includes('self.read') &&
    ctx.permissions.includes('self.clock')
  ) {
    try {
      await requireActivePerson(ctx, ctx.personId);
      activeSelf = true;
    } catch (error) {
      if (!(error instanceof HrError) || ![403, 404].includes(error.status))
        throw error;
    }
  }
  const rosterPolicyIds = config.policies
    .filter(
      (policy) =>
        policy.status === 'published' &&
        policy.isCurrent &&
        policy.definition.calculation?.mode === 'roster' &&
        !policy.availability?.reasons.length
    )
    .map((policy) => policy.id);
  // Published policies can be retired while immutable roster requests still
  // require recovery, review or revocation. Discovery must not hide that
  // history; reads and actions continue to enforce their own row permissions.
  const [visibleHistory] = await db()
    .select({ id: hrLeaveRequest.id })
    .from(hrLeaveRequest)
    .innerJoin(
      hrLeaveManagedRequest,
      and(
        eq(hrLeaveManagedRequest.requestId, hrLeaveRequest.id),
        eq(hrLeaveManagedRequest.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.calculationMode, 'roster'),
        leaveReadCondition(ctx)
      )
    )
    .limit(1);
  const [entitlementHistory] = ctx.permissions.includes('leave.entitlement')
    ? await db()
        .select({ id: hrLeaveManagedRequest.requestId })
        .from(hrLeaveManagedRequest)
        .where(
          and(
            eq(hrLeaveManagedRequest.companyId, ctx.companyId),
            eq(hrLeaveManagedRequest.calculationMode, 'roster')
          )
        )
        .limit(1)
    : [];
  const [accountHistory] =
    ctx.permissions.includes('leave.entitlement') ||
    (ctx.personId && ctx.permissions.includes('self.read'))
      ? await db()
          .select({ id: hrLeaveEntitlementAccount.id })
          .from(hrLeaveEntitlementAccount)
          .where(
            and(
              eq(hrLeaveEntitlementAccount.companyId, ctx.companyId),
              ctx.permissions.includes('leave.entitlement')
                ? undefined
                : eq(hrLeaveEntitlementAccount.personId, ctx.personId!),
              sql`(select json_extract(p.definition_json,'$.calculation.mode') from ${hrLeavePolicy} p where p.company_id=${ctx.companyId} and p.key=${hrLeaveEntitlementAccount.policyKey} and p.status='published' order by p.is_current desc,p.revision desc limit 1)='roster'`
            )
          )
          .limit(1)
      : [];
  // Workflow assignees may review without the generic leave.approve role.
  // The decision route still enforces the specific task and assignment.
  const review =
    config.canReview && (rosterPolicyIds.length > 0 || !!visibleHistory);
  const revocationReview =
    ctx.permissions.includes('leave.entitlement') &&
    (rosterPolicyIds.length > 0 || !!entitlementHistory);
  const tenantEnabled =
    !rosterTenantSettingEnforced() ||
    (await readRosterTenantSetting(ctx)).enabled;
  const submit = activeSelf && rosterPolicyIds.length > 0 && tenantEnabled;
  const read =
    (rosterTenantSettingEnforced() && canManage(ctx)) ||
    (activeSelf && rosterPolicyIds.length > 0) ||
    !!visibleHistory ||
    !!accountHistory ||
    review ||
    revocationReview;
  await current(ctx);
  const requested =
    value === undefined ? ['fixed-v1'] : (value as string).split(',');
  const selectedFormat =
    requested.includes('roster-v2') && read
      ? 'roster-v2'
      : legacy.selectedFormat;
  return {
    companyId: ctx.companyId,
    userId: ctx.userId,
    supportedFormats: read ? ['fixed-v1', 'roster-v2'] : ['fixed-v1'],
    selectedFormat,
    roster: { read, submit, review, revocationReview },
    rosterPolicyIds: submit ? rosterPolicyIds : [],
  };
}
