import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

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
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import {
  reassignmentDays,
  reassignmentOriginalEligibility,
} from './reassignment-eligibility';
import { leaveReplacementHistoryUnchanged } from './reassignment-history-guard';
import {
  companyGuard,
  idempotencyKey,
  identifier,
  manage,
  persist,
  previous,
  version,
} from './shared';
import { workflowApproverCondition } from './workflow-eligibility';
import { validLeaveReplacementHistory } from './workflow-reassignment-integrity';
import { leaveApprovalTasksUnchanged } from './workflow-task-integrity';

const inputSchema = z
  .object({
    id: identifier,
    version,
    fromTaskId: identifier,
    toUserId: identifier,
    reason: z.string().trim().min(1).max(1000),
    idempotencyKey,
  })
  .strict();
/** Candidate exposed only behind the isolated test gate, never in production.
 * The review path must validate the replacement chain. */
export async function candidateReassignLeaveTask(ctx: HrContext, raw: unknown) {
  await manage(ctx);
  const input = inputSchema.parse(raw);
  const action = 'leave.reassign.candidate';
  const replay = await previous(ctx, action, input);
  if (replay) return replay;
  const [request] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.id, input.id)
      )
    );
  if (!request) throw new HrError('Leave request not found.', 404);
  if (request.status !== 'pending' || request.version !== input.version)
    throw new HrError('Leave request changed. Refresh before continuing.', 409);
  if (
    request.userId === ctx.userId ||
    (ctx.personId && request.personId === ctx.personId)
  )
    throw new HrError('You cannot manage your own leave request.', 403);
  if (request.userId === input.toUserId)
    throw new HrError('Replacement is not eligible.', 409);
  const [managed] = await db()
    .select()
    .from(hrLeaveManagedRequest)
    .where(
      and(
        eq(hrLeaveManagedRequest.companyId, ctx.companyId),
        eq(hrLeaveManagedRequest.requestId, input.id)
      )
    );
  if (!managed) throw new HrError('Managed leave request not found.', 404);
  let snapshot: any;
  try {
    snapshot = JSON.parse(managed.snapshotJson);
  } catch {
    throw new HrError(
      'Leave approval tasks are inconsistent. Contact HR.',
      409
    );
  }
  const tasks: (typeof hrLeaveApprovalTask.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveApprovalTask)
    .where(
      and(
        eq(hrLeaveApprovalTask.companyId, ctx.companyId),
        eq(hrLeaveApprovalTask.requestId, input.id)
      )
    )
    .limit(601);
  const history: (typeof hrLeaveTaskReassignment.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveTaskReassignment)
    .where(
      and(
        eq(hrLeaveTaskReassignment.companyId, ctx.companyId),
        eq(hrLeaveTaskReassignment.requestId, input.id)
      )
    )
    .limit(501);
  const records = history.map(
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
    !validLeaveReplacementHistory({
      companyId: ctx.companyId,
      requestId: input.id,
      stages: snapshot?.stages,
      stepCount: managed.stepCount,
      currentStep: managed.currentStep,
      requestVersion: request.version,
      tasks,
      replacements: records,
    })
  )
    throw new HrError(
      'Leave approval tasks are inconsistent. Contact HR.',
      409
    );
  const from = tasks.find((t) => t.id === input.fromTaskId);
  if (
    !from ||
    from.stepIndex !== managed.currentStep ||
    from.decision !== 'pending' ||
    history.some((h) => h.fromTaskId === from.id)
  )
    throw new HrError('Approval task is not available for reassignment.', 409);
  if (
    tasks.some(
      (t) => t.stepIndex === from.stepIndex && t.userId === input.toUserId
    )
  )
    throw new HrError('Replacement is not eligible.', 409);
  const oldCondition = reassignmentOriginalEligibility(
    ctx,
    request,
    snapshot,
    from,
    history
  );
  const days = reassignmentDays(request);
  const newCondition = workflowApproverCondition(
    ctx,
    request.personId,
    { kind: 'users', userIds: [input.toUserId] },
    days,
    false
  );
  const [target] = await db()
    .select({ id: hrMembership.userId, name: user.name })
    .from(hrMembership)
    .innerJoin(user, eq(user.id, hrMembership.userId))
    .where(and(newCondition, eq(hrMembership.userId, input.toUserId)));
  if (!target) throw new HrError('Replacement is not eligible.', 409);
  const newTaskId = getUuid();
  const now = Date.now();
  return persist(
    ctx,
    action,
    input,
    { id: input.id },
    (q) => [
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id}=${input.id} and ${hrLeaveRequest.status}='pending' and ${hrLeaveRequest.version}=${input.version} and ${hrLeaveRequest.personId}=${request.personId} and ${hrLeaveRequest.userId}=${request.userId} and ${hrLeaveRequest.startOn}=${request.startOn} and ${hrLeaveRequest.endOn}=${request.endOn})`,
        'Leave request changed. Refresh before continuing.'
      ),
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveManagedRequest} where ${hrLeaveManagedRequest.companyId}=${ctx.companyId} and ${hrLeaveManagedRequest.requestId}=${input.id} and ${hrLeaveManagedRequest.currentStep}=${managed.currentStep} and ${hrLeaveManagedRequest.stepCount}=${managed.stepCount} and ${hrLeaveManagedRequest.snapshotJson}=${managed.snapshotJson})`,
        'Leave request changed. Refresh before continuing.'
      ),
      companyGuard(
        ctx,
        leaveApprovalTasksUnchanged(ctx.companyId, input.id, tasks)
      ),
      companyGuard(
        ctx,
        leaveReplacementHistoryUnchanged(ctx.companyId, input.id, history)
      ),
      companyGuard(
        ctx,
        sql`not exists(select 1 from ${hrMembership} where ${oldCondition} and ${hrMembership.userId}=${from.userId})`,
        'Approval task is still eligible or changed.'
      ),
      companyGuard(
        ctx,
        sql`exists(select 1 from ${hrMembership} where ${newCondition} and ${hrMembership.userId}=${input.toUserId})`,
        'Replacement is not eligible.'
      ),
      q.insert(hrLeaveApprovalTask).values({
        id: newTaskId,
        companyId: ctx.companyId,
        requestId: input.id,
        stepIndex: from.stepIndex,
        userId: target.id,
        userName: target.name,
        selectorKind: from.selectorKind,
      }),
      q.insert(hrLeaveTaskReassignment).values({
        id: getUuid(),
        companyId: ctx.companyId,
        requestId: input.id,
        stepIndex: from.stepIndex,
        fromTaskId: from.id,
        toTaskId: newTaskId,
        actorId: ctx.userId,
        reason: input.reason,
        requestVersion: input.version,
        requestKey: input.idempotencyKey,
        createdAt: now,
      }),
      q
        .update(hrLeaveRequest)
        .set({ version: input.version + 1, updatedAt: now })
        .where(
          and(
            eq(hrLeaveRequest.companyId, ctx.companyId),
            eq(hrLeaveRequest.id, input.id)
          )
        ),
    ],
    {
      personId: request.personId,
      before: { taskId: from.id, userId: from.userId },
      after: { taskId: newTaskId, userId: target.id },
    }
  );
}
