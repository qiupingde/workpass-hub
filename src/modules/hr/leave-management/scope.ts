import { and, eq, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  hrAssignment,
  hrMembership,
  hrPerson,
} from '@/config/db/hr-core-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrOrganizationUnit,
  hrPersonOrganization,
} from '@/config/db/hr-org-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';

import { workflowApprovalPermission } from './workflow-eligibility';

export function fullAssignmentScope(ctx: HrContext) {
  return sql`not exists(with recursive days(day) as (select ${hrLeaveRequest.startOn} union all select date(day,'+1 day') from days where day<${hrLeaveRequest.endOn}) select 1 from days where not exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${hrLeaveRequest.personId} and ${hrAssignment.foremanUserId}=${ctx.userId} and ${hrAssignment.startOn}<=days.day and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=days.day)))
    and not exists(select 1 from ${hrLeaveSegment} where ${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id} and not exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${hrLeaveRequest.personId} and ${hrAssignment.foremanUserId}=${ctx.userId} and ${hrAssignment.startOn}<=${hrLeaveSegment.date} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${hrLeaveSegment.date})))`;
}
export const isManaged = () =>
  sql`exists(select 1 from ${hrLeaveManagedRequest} where ${hrLeaveManagedRequest.requestId}=${hrLeaveRequest.id} and ${hrLeaveManagedRequest.companyId}=${hrLeaveRequest.companyId})`;
export const legacyLeaveReviewer = (ctx: HrContext) =>
  ['admin', 'hr', 'foreman'].includes(ctx.role) &&
  ctx.permissions.includes('leave.approve');
export function leaveReviewScope(ctx: HrContext, currentOnly = true) {
  const legacy = legacyLeaveReviewer(ctx)
    ? and(
        sql`${hrLeaveRequest.userId} <> ${ctx.userId}`,
        ctx.personId
          ? sql`${hrLeaveRequest.personId} <> ${ctx.personId}`
          : undefined,
        ctx.role === 'foreman' ? fullAssignmentScope(ctx) : undefined
      )!
    : sql`0`;
  return or(
    and(sql`not (${isManaged()})`, legacy),
    managedReviewScope(ctx, currentOnly)
  )!;
}
/** Same own/review visibility as the mobile leave list, without importing leave.ts. */
export function leaveOwnScope(ctx: HrContext) {
  return ctx.personId &&
    ctx.permissions.includes('self.read') &&
    ctx.permissions.includes('self.clock')
    ? eq(hrLeaveRequest.personId, ctx.personId)
    : sql`0`;
}
export function leaveReadCondition(ctx: HrContext) {
  return and(
    eq(hrLeaveRequest.companyId, ctx.companyId),
    or(leaveOwnScope(ctx), leaveReviewScope(ctx, false))
  )!;
}
export function managedReviewScope(ctx: HrContext, currentOnly = true) {
  return and(
    sql`exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.userId}=${ctx.userId} and ${hrMembership.active}=1 and exists(select 1 from ${user} where ${user.id}=${hrMembership.userId} and ${user.type}='user') and ${workflowApprovalPermission(ctx.companyId)} and (${hrMembership.personId} is null or exists(select 1 from ${hrPerson} where ${hrPerson.id}=${hrMembership.personId} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.status}<>'inactive')))`,
    sql`${hrLeaveRequest.userId}<>${ctx.userId}`,
    ctx.personId ? sql`${hrLeaveRequest.personId}<>${ctx.personId}` : undefined,
    sql`exists(select 1 from ${hrLeaveApprovalTask} join ${hrLeaveManagedRequest} on ${hrLeaveManagedRequest.requestId}=${hrLeaveApprovalTask.requestId} where ${hrLeaveApprovalTask.requestId}=${hrLeaveRequest.id} and ${hrLeaveApprovalTask.companyId}=${ctx.companyId} and ${hrLeaveApprovalTask.userId}=${ctx.userId} and ${currentOnly ? sql`${hrLeaveApprovalTask.stepIndex}=${hrLeaveManagedRequest.currentStep} and ${hrLeaveApprovalTask.decision}='pending'` : sql`1`} and (${hrLeaveApprovalTask.selectorKind}='users' or (${hrLeaveApprovalTask.selectorKind}='positions' and exists(select 1 from ${hrPersonOrganization} join ${hrOrganizationUnit} on ${hrOrganizationUnit.id}=${hrPersonOrganization.positionId} and ${hrOrganizationUnit.companyId}=${ctx.companyId} and ${hrOrganizationUnit.active}=1 and ${hrOrganizationUnit.kind}='position' where ${hrPersonOrganization.companyId}=${ctx.companyId} and ${hrPersonOrganization.personId}=${ctx.personId ?? ''} and ${hrOrganizationUnit.id} in (select value from json_each(json_extract(case when json_valid(${hrLeaveManagedRequest.snapshotJson}) then ${hrLeaveManagedRequest.snapshotJson} else '{}' end, '$.stages[' || ${hrLeaveApprovalTask.stepIndex} || '].selector.positionIds'))))) or (${hrLeaveApprovalTask.selectorKind}='roles' and exists(select 1 from json_each(json_extract(case when json_valid(${hrLeaveManagedRequest.snapshotJson}) then ${hrLeaveManagedRequest.snapshotJson} else '{}' end, '$.stages[' || ${hrLeaveApprovalTask.stepIndex} || '].selector.roleIds')) where value=${ctx.role})) or (${hrLeaveApprovalTask.selectorKind}='hr' and ${['admin', 'hr'].includes(ctx.role) ? 1 : 0}=1) or (${hrLeaveApprovalTask.selectorKind}='foreman' and ${ctx.role === 'foreman' ? 1 : 0}=1 and ${fullAssignmentScope(ctx)})))`
  )!;
}
export async function hasManagedReview(ctx: HrContext) {
  const [v] = await db()
    .select({ id: hrLeaveRequest.id })
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        managedReviewScope(ctx, false)
      )
    )
    .limit(1);
  return !!v;
}
export function frozenMemberGuard(ctx: HrContext, requestId: string) {
  return sql`not exists(select 1 from ${hrLeaveApprovalTask} where ${hrLeaveApprovalTask.requestId}=${requestId} and ${hrLeaveApprovalTask.companyId}=${ctx.companyId} and not exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.userId}=${hrLeaveApprovalTask.userId} and ${hrMembership.active}=1))`;
}
