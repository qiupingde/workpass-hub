import { and, or, sql } from 'drizzle-orm';

import { hrMembership, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';

import { managedReviewScope } from './scope';
import { workflowApprovalPermission } from './workflow-eligibility';

/** Used only after enabling the isolated test gate; integrity is checked separately. */
export function candidateReassignmentReviewScope(ctx: HrContext) {
  const liveMember = sql`exists(select 1 from ${hrMembership} where ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.userId}=${ctx.userId} and ${hrMembership.active}=1 and exists(select 1 from ${user} where ${user.id}=${hrMembership.userId} and ${user.type}='user') and ${workflowApprovalPermission(ctx.companyId)} and (${hrMembership.personId} is null or exists(select 1 from ${hrPerson} where ${hrPerson.id}=${hrMembership.personId} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.id}<>${hrLeaveRequest.personId} and ${hrPerson.status}<>'inactive')))`;
  const replacement = sql`exists(select 1 from ${hrLeaveApprovalTask} t join ${hrLeaveManagedRequest} m on m.request_id=t.request_id and m.company_id=t.company_id join ${hrLeaveTaskReassignment} r on r.to_task_id=t.id and r.company_id=t.company_id and r.request_id=t.request_id and r.step_index=t.step_index where t.request_id=${hrLeaveRequest.id} and t.company_id=${ctx.companyId} and t.user_id=${ctx.userId} and t.step_index=m.current_step and t.decision='pending' and not exists(select 1 from ${hrLeaveTaskReassignment} next where next.company_id=t.company_id and next.request_id=t.request_id and next.from_task_id=t.id))`;
  const notReplaced = sql`not exists(select 1 from ${hrLeaveApprovalTask} t join ${hrLeaveManagedRequest} m on m.request_id=t.request_id and m.company_id=t.company_id join ${hrLeaveTaskReassignment} r on r.from_task_id=t.id and r.company_id=t.company_id and r.request_id=t.request_id where t.request_id=${hrLeaveRequest.id} and t.company_id=${ctx.companyId} and t.user_id=${ctx.userId} and t.step_index=m.current_step)`;
  return and(
    liveMember,
    sql`${hrLeaveRequest.userId}<>${ctx.userId}`,
    ctx.personId ? sql`${hrLeaveRequest.personId}<>${ctx.personId}` : undefined,
    notReplaced,
    or(managedReviewScope(ctx), replacement)
  )!;
}
