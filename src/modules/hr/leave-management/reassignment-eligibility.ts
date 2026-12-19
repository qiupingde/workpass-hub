import { and, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  hrLeaveApprovalTask,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { LeaveApproverRule } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { fullAssignmentScope } from './scope';
import { identifier } from './shared';
import { workflowApproverCondition } from './workflow-eligibility';

const selector = z
  .object({
    kind: z.enum(['users', 'hr', 'foreman', 'roles', 'positions']),
    userIds: z.array(identifier).min(1).max(20).optional(),
    roleIds: z.array(identifier).min(1).max(6).optional(),
    positionIds: z.array(identifier).min(1).max(20).optional(),
  })
  .passthrough()
  .refine((v) => v.kind !== 'users' || !!v.userIds)
  .refine((v) => v.kind !== 'roles' || !!v.roleIds)
  .refine((v) => v.kind !== 'positions' || !!v.positionIds);

export function reassignmentDays(request: typeof hrLeaveRequest.$inferSelect) {
  const days: string[] = [];
  for (
    let d = Date.parse(request.startOn + 'T00:00:00Z');
    d <= Date.parse(request.endOn + 'T00:00:00Z') && days.length < 31;
    d += 86400000
  )
    days.push(new Date(d).toISOString().slice(0, 10));
  if (!days.length || days[days.length - 1] !== request.endOn)
    throw new HrError('Leave dates are inconsistent.', 409);
  return days;
}
export function reassignmentOriginalEligibility(
  ctx: HrContext,
  request: typeof hrLeaveRequest.$inferSelect,
  snapshot: any,
  from: typeof hrLeaveApprovalTask.$inferSelect,
  history: (typeof hrLeaveTaskReassignment.$inferSelect)[]
) {
  const parsed = selector.safeParse(
    snapshot?.stages?.[from.stepIndex]?.selector
  );
  if (!parsed.success || parsed.data.kind !== from.selectorKind)
    throw new HrError(
      'Leave approval tasks are inconsistent. Contact HR.',
      409
    );
  const replaced = history.some((h) => h.toTaskId === from.id);
  const eligibility = workflowApproverCondition(
    ctx,
    request.personId,
    replaced
      ? { kind: 'users', userIds: [from.userId] }
      : (parsed.data as LeaveApproverRule),
    reassignmentDays(request),
    false
  );
  return !replaced && parsed.data.kind === 'foreman'
    ? and(
        eligibility,
        sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id}=${request.id} and ${fullAssignmentScope({ ...ctx, userId: from.userId })})`
      )!
    : eligibility;
}
