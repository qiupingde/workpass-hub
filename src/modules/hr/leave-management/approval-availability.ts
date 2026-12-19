import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany, hrMembership } from '@/config/db/hr-core-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';
import { assertPermission, HrError } from '@/modules/hr/core';

import { reassignmentOriginalEligibility } from './reassignment-eligibility';
import {
  leaveApprovalTasksUnchanged,
  validLeaveApprovalTasks,
} from './workflow-task-integrity';

/** Advisory only. Revalidates frozen tasks and current eligibility in one final read. */
export async function ownApprovalAvailability(
  ctx: HrContext,
  id: string,
  expectedVersion?: number
) {
  assertPermission(ctx, 'self.read');
  assertPermission(ctx, 'self.clock');
  if (!ctx.personId) throw new HrError('Leave request not found.', 404);
  const [request] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.id, id),
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.personId, ctx.personId),
        eq(hrLeaveRequest.userId, ctx.userId)
      )
    )
    .limit(1);
  if (!request) throw new HrError('Leave request not found.', 404);
  if (expectedVersion !== undefined && request.version !== expectedVersion)
    throw new HrError('Record changed. Refresh and try again.', 409);
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, request.id)
      )
    )
    .limit(1);
  if (!managed || request.status !== 'pending')
    return { status: 'unknown' as const };
  let snapshot: any;
  try {
    snapshot = JSON.parse(managed.snapshotJson);
  } catch {
    return { status: 'unknown' as const };
  }
  const tasks: (typeof hrLeaveApprovalTask.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.companyId, ctx.companyId),
        eq(hrLeaveApprovalTask.requestId, request.id)
      )
    )
    .limit(101);
  if (
    !validLeaveApprovalTasks(
      snapshot?.stages,
      managed.stepCount,
      managed.currentStep,
      tasks
    )
  )
    return { status: 'unknown' as const };
  const pending = tasks.filter(
    (task) =>
      task.stepIndex === managed.currentStep && task.decision === 'pending'
  );
  if (!pending.length) return { status: 'unknown' as const };
  let eligible;
  try {
    eligible = pending.map((task) => {
      if (task.userId === request.userId) return sql`0`;
      const condition = reassignmentOriginalEligibility(
        ctx,
        request,
        snapshot,
        task,
        []
      );
      return sql`exists(select 1 from ${hrMembership} where ${condition} and ${hrMembership.userId}=${task.userId})`;
    });
  } catch {
    return { status: 'unknown' as const };
  }
  const join =
    snapshot.stages[managed.currentStep].mode === 'all'
      ? sql` and `
      : sql` or `;
  const condition = sql.join(eligible, join);
  const [checked] = await db()
    .select({ ok: sql<number>`case when (${condition}) then 1 else 0 end` })
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.id, request.id),
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.personId, ctx.personId),
        eq(hrLeaveRequest.userId, ctx.userId),
        eq(hrLeaveRequest.status, 'pending'),
        eq(hrLeaveRequest.version, request.version),
        eq(hrLeaveRequest.startOn, request.startOn),
        eq(hrLeaveRequest.endOn, request.endOn),
        sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${request.id} and m.current_step=${managed.currentStep} and m.step_count=${managed.stepCount} and m.snapshot_json=${managed.snapshotJson})`,
        leaveApprovalTasksUnchanged(ctx.companyId, request.id, tasks)
      )
    )
    .limit(1);
  if (!checked)
    throw new HrError('Record changed. Refresh and try again.', 409);
  return {
    status:
      Number(checked.ok) === 1
        ? ('not_detected' as const)
        : ('needs_attention' as const),
  };
}

/** Reject a result when the employee's request changed before the HTTP response guard. */
export function approvalAvailabilityVersionGuard(
  ctx: HrContext,
  id: string,
  version: number
) {
  return guard({
    table: hrCompany,
    column: 'createdAt',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.id}=${id} and ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.userId}=${ctx.userId} and ${hrLeaveRequest.personId}=${ctx.personId ?? ''} and ${hrLeaveRequest.version}=${version})`,
    message: 'Record changed. Refresh and try again.',
  });
}
