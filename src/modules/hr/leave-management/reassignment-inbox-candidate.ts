import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveApprovalTask,
  hrLeaveManagedRequest,
  hrLeaveTaskReassignment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { isolatedLeaveReassignmentEnabled } from './reassignment-gate';
import { leaveReplacementHistoryUnchanged } from './reassignment-history-guard';
import { candidateReassignmentReviewScope } from './reassignment-review-scope';
import { current, identifier } from './shared';
import { resolveLeaveReplacementHistory } from './workflow-reassignment-integrity';
import { leaveApprovalTasksUnchanged } from './workflow-task-integrity';

const cursorPayload = z
  .object({
    beforeTime: z.number().int().nonnegative().safe(),
    beforeId: identifier,
  })
  .strict();
const query = z
  .object({
    cursor: z.string().min(1).max(1024).optional(),
    id: identifier.optional(),
  })
  .refine(
    (value) => !value.cursor || !value.id,
    'Choose an ID or a cursor, not both.'
  );
function cursorKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new HrError('Leave reassignment is not available.', 503);
  return createHash('sha256')
    .update('leave-reassignment-inbox-v1\0')
    .update(secret)
    .digest();
}
function cursorAad(ctx: HrContext, purpose: string) {
  return Buffer.from(JSON.stringify([ctx.companyId, ctx.userId, purpose]));
}
export function encodeReassignmentCursor(
  ctx: HrContext,
  value: z.infer<typeof cursorPayload>,
  purpose = 'reviewer'
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cursorKey(), iv);
  cipher.setAAD(cursorAad(ctx, purpose));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    'base64url'
  );
}
export function decodeReassignmentCursor(
  ctx: HrContext,
  value: string | undefined,
  purpose = 'reviewer'
) {
  if (!value) return undefined;
  try {
    const blob = Buffer.from(value, 'base64url');
    if (blob.length < 29) throw new Error('Invalid cursor');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      cursorKey(),
      blob.subarray(0, 12)
    );
    decipher.setAAD(cursorAad(ctx, purpose));
    decipher.setAuthTag(blob.subarray(12, 28));
    return cursorPayload.parse(
      JSON.parse(
        Buffer.concat([
          decipher.update(blob.subarray(28)),
          decipher.final(),
        ]).toString('utf8')
      )
    );
  } catch {
    throw new HrError('Invalid leave inbox cursor.', 400);
  }
}

/** Test-only reviewer inbox. A full chain and scope recheck precede every disclosure. */
export async function candidateReassignmentInbox(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  if (!isolatedLeaveReassignmentEnabled())
    throw new HrError('Leave reassignment is not available.', 404);
  await current(ctx);
  const input = query.parse(raw);
  const page = decodeReassignmentCursor(ctx, input.cursor);
  const rows: (typeof hrLeaveRequest.$inferSelect)[] = await db()
    .select()
    .from(hrLeaveRequest)
    .where(
      and(
        eq(hrLeaveRequest.companyId, ctx.companyId),
        eq(hrLeaveRequest.status, 'pending'),
        input.id ? eq(hrLeaveRequest.id, input.id) : undefined,
        candidateReassignmentReviewScope(ctx),
        sql`exists(select 1 from ${hrLeaveTaskReassignment} r where r.company_id=${ctx.companyId} and r.request_id=${hrLeaveRequest.id})`,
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
    if (!managed || managed.calculationMode !== 'fixed') continue;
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
    if (
      !effective?.some(
        (t) =>
          t.stepIndex === managed.currentStep &&
          t.userId === ctx.userId &&
          t.decision === 'pending'
      )
    )
      continue;
    // Re-check authorization and every object used above in a single read.
    const [verified] = await db()
      .select({
        id: hrLeaveRequest.id,
        personId: hrLeaveRequest.personId,
        personName: hrPerson.fullName,
        leaveType: hrLeaveRequest.leaveType,
        startOn: hrLeaveRequest.startOn,
        endOn: hrLeaveRequest.endOn,
        reason: hrLeaveRequest.reason,
        version: hrLeaveRequest.version,
        updatedAt: hrLeaveRequest.updatedAt,
      })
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
          candidateReassignmentReviewScope(ctx),
          sql`exists(select 1 from ${hrLeaveManagedRequest} m where m.company_id=${ctx.companyId} and m.request_id=${request.id} and m.current_step=${managed.currentStep} and m.step_count=${managed.stepCount} and m.snapshot_json=${managed.snapshotJson} and m.duration_minutes=${managed.durationMinutes} and m.policy_name=${managed.policyName} and m.calculation_mode='fixed')`,
          leaveApprovalTasksUnchanged(ctx.companyId, request.id, tasks),
          leaveReplacementHistoryUnchanged(ctx.companyId, request.id, history)
        )
      )
      .limit(1);
    if (!verified) continue;
    const translations = z
      .record(z.string(), z.string().max(100))
      .safeParse(snapshot.definition?.nameTranslations);
    items.push({
      ...verified,
      durationMinutes: managed.durationMinutes,
      policyName: managed.policyName,
      ...(translations.success
        ? { policyNameTranslations: translations.data }
        : {}),
      currentStep: managed.currentStep + 1,
      stepCount: managed.stepCount,
      approvers: effective
        .filter((t) => t.stepIndex === managed.currentStep)
        .map((t) => ({
          userId: t.userId,
          name: t.userName,
          decision: t.decision,
        })),
    });
  }
  await current(ctx);
  const last = scanned.at(-1);
  return {
    items,
    nextCursor:
      rows.length > 50 && last
        ? encodeReassignmentCursor(ctx, {
            beforeTime: last.createdAt,
            beforeId: last.id,
          })
        : null,
  };
}
