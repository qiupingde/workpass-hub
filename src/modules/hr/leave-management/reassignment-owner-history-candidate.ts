import { and, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrMembership } from '@/config/db/hr-core-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, HrError } from '../core';
import { guardLeaveHttpReplay } from '../leave-http-session';
import { isolatedLeaveReassignmentEnabled } from './reassignment-gate';
import { leaveReplacementHistoryUnchanged } from './reassignment-history-guard';
import { current, identifier } from './shared';
import { resolveLeaveReplacementHistory } from './workflow-reassignment-integrity';
import {
  LEAVE_TASKS_INCONSISTENT,
  leaveApprovalTasksUnchanged,
} from './workflow-task-integrity';

/** Isolated candidate: only the employee owning the request may read this history. */
export async function candidateOwnerReassignmentHistory(
  ctx: HrContext,
  raw: unknown
) {
  if (!isolatedLeaveReassignmentEnabled())
    throw new HrError('Leave reassignment is not available.', 404);
  await current(ctx);
  assertPermission(ctx, 'self.read');
  assertPermission(ctx, 'self.clock');
  const requestId = identifier.parse(raw);
  if (!ctx.personId) throw new HrError('Record not found in this company', 404);
  const [request] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.id, requestId),
        eq(hrLeaveRequest.personId, ctx.personId)
      )
    )
    .limit(1);
  if (!request) throw new HrError('Record not found in this company', 404);
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, requestId)
      )
    )
    .limit(1);
  const tasks: (typeof hrLeaveApprovalTask.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.companyId, ctx.companyId),
        eq(hrLeaveApprovalTask.requestId, requestId)
      )
    )
    .limit(601);
  const history: (typeof hrLeaveTaskReassignment.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveTaskReassignment)
    .where(
      and(
        eq(hrLeaveTaskReassignment.companyId, ctx.companyId),
        eq(hrLeaveTaskReassignment.requestId, requestId)
      )
    )
    .limit(501);
  if (!managed || history.length > 500)
    throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
  let snapshot: any;
  try {
    snapshot = JSON.parse(managed.snapshotJson);
  } catch {
    throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
  }
  const replacements = history.map(
    ({
      companyId,
      requestId,
      stepIndex,
      fromTaskId,
      toTaskId,
      actorId,
      reason,
      requestVersion,
    }) => ({
      companyId,
      requestId,
      stepIndex,
      fromTaskId,
      toTaskId,
      actorId,
      reason,
      requestVersion,
    })
  );
  if (
    !resolveLeaveReplacementHistory({
      companyId: ctx.companyId,
      requestId,
      stages: snapshot?.stages,
      stepCount: managed.stepCount,
      currentStep: managed.currentStep,
      requestVersion: request.version,
      tasks,
      replacements,
      ...(request.status === 'pending'
        ? {}
        : {
            terminalStatus: request.status as
              | 'approved'
              | 'rejected'
              | 'cancelled',
          }),
    })
  )
    throw new HrError(LEAVE_TASKS_INCONSISTENT, 409);
  const actorIds = [...new Set(history.map((h) => h.actorId))];
  const actors: { id: string; name: string }[] = [];
  for (let index = 0; index < actorIds.length; index += 50)
    actors.push(
      ...(await db()
        .select({ id: user.id, name: user.name })
        .from(user)
        .innerJoin(
          hrMembership,
          and(
            eq(hrMembership.userId, user.id),
            eq(hrMembership.companyId, ctx.companyId)
          )
        )
        .where(inArray(user.id, actorIds.slice(index, index + 50))))
    );
  const [verified] = await db()
    .select({ id: hrLeaveRequest.id })
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.id, requestId),
        eq(hrLeaveRequest.personId, ctx.personId),
        eq(hrLeaveRequest.version, request.version),
        eq(hrLeaveRequest.status, request.status),
        sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${requestId} and m.current_step=${managed.currentStep} and m.step_count=${managed.stepCount} and m.snapshot_json=${managed.snapshotJson})`,
        leaveApprovalTasksUnchanged(ctx.companyId, requestId, tasks),
        leaveReplacementHistoryUnchanged(ctx.companyId, requestId, history)
      )
    )
    .limit(1);
  await current(ctx);
  await guardLeaveHttpReplay(ctx);
  if (!verified)
    throw new HrError('Leave request changed. Refresh before continuing.', 409);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return {
    items: history
      .sort((a, b) => a.requestVersion - b.requestVersion)
      .map((entry) => ({
        step: entry.stepIndex + 1,
        fromName: byId.get(entry.fromTaskId)!.userName,
        toName: byId.get(entry.toTaskId)!.userName,
        actorName:
          actors.find((actor) => actor.id === entry.actorId)?.name ?? null,
        reason: entry.reason,
        createdAt: entry.createdAt,
      })),
  };
}
