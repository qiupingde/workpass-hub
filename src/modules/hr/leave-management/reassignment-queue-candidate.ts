import { and, desc, eq, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrMembership, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError, permissionGuard } from '../core';
import { leaveHttpSessionGuard } from '../leave-http-session';
import { reassignmentOriginalEligibility } from './reassignment-eligibility';
import { isolatedLeaveReassignmentEnabled } from './reassignment-gate';
import { leaveReplacementHistoryUnchanged } from './reassignment-history-guard';
import {
  decodeReassignmentCursor,
  encodeReassignmentCursor,
} from './reassignment-inbox-candidate';
import { companyGuard, manage } from './shared';
import { resolveLeaveReplacementHistory } from './workflow-reassignment-integrity';
import { leaveApprovalTasksUnchanged } from './workflow-task-integrity';

const query = z.object({ cursor: z.string().min(1).max(1024).optional() });
/** Management queue omits leave reason and only exposes validated unavailable tasks. */
export async function candidateReassignmentQueue(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  if (!isolatedLeaveReassignmentEnabled())
    throw new HrError('Leave reassignment is not available.', 404);
  await manage(ctx);
  const page = decodeReassignmentCursor(
    ctx,
    query.parse(raw).cursor,
    'manager'
  );
  const rows: (typeof hrLeaveRequest.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.status, 'pending'),
        sql`${hrLeaveRequest.userId}<>${ctx.userId}`,
        ctx.personId
          ? sql`${hrLeaveRequest.personId}<>${ctx.personId}`
          : undefined,
        page === undefined
          ? undefined
          : or(
              sql`${hrLeaveRequest.createdAt}<${page.beforeTime}`,
              and(
                eq(hrLeaveRequest.createdAt, page.beforeTime),
                sql`${hrLeaveRequest.id}<${page.beforeId}`
              )
            )
      )
    )
    .orderBy(desc(hrLeaveRequest.createdAt), desc(hrLeaveRequest.id))
    .limit(51);
  const scanned = rows.slice(0, 50);
  const items = [];
  const resultGuards: AtomicStep[] = [];
  let guardedTasks = 0;
  for (const request of scanned) {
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
    if (!managed) continue;
    let snapshot: any;
    try {
      snapshot = JSON.parse(managed.snapshotJson);
    } catch {
      continue;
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
      .limit(601);
    const history: (typeof hrLeaveTaskReassignment.$inferSelect)[] = await db()
      .select()
      .from(hrLeaveTaskReassignment)
      .where(
        and(
          eq(hrLeaveTaskReassignment.companyId, ctx.companyId),
          eq(hrLeaveTaskReassignment.requestId, request.id)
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
    const effective = resolveLeaveReplacementHistory({
      companyId: ctx.companyId,
      requestId: request.id,
      stages: snapshot?.stages,
      stepCount: managed.stepCount,
      currentStep: managed.currentStep,
      requestVersion: request.version,
      tasks,
      replacements: records,
    });
    if (!effective) continue;
    const unavailable: { id: string; name: string }[] = [];
    const unavailableConditions: SQL[] = [];
    for (const task of effective.filter(
      (t) => t.stepIndex === managed.currentStep && t.decision === 'pending'
    )) {
      let condition;
      try {
        condition = reassignmentOriginalEligibility(
          ctx,
          request,
          snapshot,
          task,
          history
        );
      } catch {
        continue;
      }
      const [verified] = await db()
        .select({ name: hrPerson.fullName })
        .from(hrLeaveRequest)
        .innerJoin(
          hrPerson,
          and(
            eq(hrPerson.companyId, hrLeaveRequest.companyId),
            eq(hrPerson.id, hrLeaveRequest.personId)
          )
        )
        .where(
          and(
            eq(hrLeaveRequest.companyId, ctx.companyId),
            eq(hrLeaveRequest.id, request.id),
            eq(hrLeaveRequest.status, 'pending'),
            eq(hrLeaveRequest.version, request.version),
            eq(hrLeaveRequest.personId, request.personId),
            eq(hrLeaveRequest.userId, request.userId),
            eq(hrLeaveRequest.startOn, request.startOn),
            eq(hrLeaveRequest.endOn, request.endOn),
            sql`not exists(select 1 from ${hrMembership} where ${condition} and ${hrMembership.userId}=${task.userId})`,
            sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${request.id} and m.current_step=${managed.currentStep} and m.step_count=${managed.stepCount} and m.snapshot_json=${managed.snapshotJson})`,
            leaveApprovalTasksUnchanged(ctx.companyId, request.id, tasks),
            leaveReplacementHistoryUnchanged(ctx.companyId, request.id, history)
          )
        )
        .limit(1);
      if (verified) {
        unavailable.push({ id: task.id, name: task.userName });
        unavailableConditions.push(
          sql`not exists(select 1 from ${hrMembership} where ${condition} and ${hrMembership.userId}=${task.userId})`
        );
      }
    }
    if (!unavailable.length) continue;
    const [person] = await db()
      .select({ name: hrPerson.fullName })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          eq(hrPerson.id, request.personId)
        )
      )
      .limit(1);
    if (!person) continue;
    guardedTasks += unavailableConditions.length;
    if (guardedTasks > 500)
      throw new HrError('Too many reassignment tasks for this page.', 409);
    for (const condition of unavailableConditions)
      resultGuards.push(
        companyGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveRequest} where
      ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id}=${request.id}
      and ${hrLeaveRequest.status}='pending' and ${hrLeaveRequest.version}=${request.version}
      and ${hrLeaveRequest.personId}=${request.personId} and ${hrLeaveRequest.userId}=${request.userId}
      and ${hrLeaveRequest.startOn}=${request.startOn} and ${hrLeaveRequest.endOn}=${request.endOn}
      and exists(select 1 from ${hrPerson} p where p.company_id=${ctx.companyId} and p.id=${request.personId} and p.full_name=${person.name})
      and exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${request.id} and m.current_step=${managed.currentStep} and m.step_count=${managed.stepCount} and m.snapshot_json=${managed.snapshotJson})
      and ${leaveApprovalTasksUnchanged(ctx.companyId, request.id, tasks)}
      and ${leaveReplacementHistoryUnchanged(ctx.companyId, request.id, history)}
      and ${condition})`,
          'Leave request changed. Refresh before continuing.'
        )
      );
    items.push({
      id: request.id,
      version: request.version,
      personId: request.personId,
      applicantUserId: request.userId,
      personName: person.name,
      startOn: request.startOn,
      endOn: request.endOn,
      currentStep: managed.currentStep + 1,
      stepCount: managed.stepCount,
      unavailable,
      occupiedUserIds: tasks
        .filter((t) => t.stepIndex === managed.currentStep)
        .map((t) => t.userId),
    });
  }
  await manage(ctx);
  await atomic(() => [
    permissionGuard(ctx),
    leaveHttpSessionGuard(ctx),
    ...resultGuards,
  ]);
  const last = scanned.at(-1);
  return {
    items,
    nextCursor:
      rows.length > 50 && last
        ? encodeReassignmentCursor(
            ctx,
            { beforeTime: last.createdAt, beforeId: last.id },
            'manager'
          )
        : null,
  };
}
