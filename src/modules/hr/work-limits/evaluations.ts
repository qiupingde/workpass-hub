import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  hrWorkLimitEvaluation as evaluations,
  hrWorkLimitException as exceptions,
} from '@/config/db/hr-work-limit-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkLimitEvaluation,
  WorkLimitException,
  WorkLimitOperation,
  WorkLimitPreview,
  WorkLimitTarget,
} from '@/config/hr/work-limits';
import { getUuid } from '@/lib/hash';

import { assertPermission, getContext, HrError } from '../core';
import { readBatch } from '../read-batch';
import { readableEvaluation, readableException } from './access';
import { prepareWorkLimitIntent } from './intent';
import { persist, previous } from './persistence';
import { prepareWorkLimitPlan } from './plan';
import {
  current,
  id,
  key,
  limitGuard,
  operationSchema,
  reason,
  reviewerCondition,
  version,
  WorkLimitError,
} from './shared';
import { sourceGuard } from './source';

type EvaluationRow = typeof evaluations.$inferSelect;
export async function freshEvaluation(e: EvaluationRow) {
  try {
    const ctx = await getContext(e.actorId, e.companyId),
      targets = JSON.parse(e.targetsJson) as WorkLimitTarget[];
    const intent = await prepareWorkLimitIntent(
      ctx,
      JSON.parse(e.operationJson),
      targets.map((t) => t.timesheetId!)
    );
    const plan = await prepareWorkLimitPlan(ctx, {
      operation: intent.operation,
      changes: intent.changes,
    });
    return {
      ctx,
      intent,
      plan,
      current:
        plan.sourceFingerprint === e.sourceFingerprint &&
        plan.preview.inputFingerprint === e.inputFingerprint,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'HrError' ||
        error.name === 'ZodError' ||
        /not found|changed|Permission|already|assigned|approved payroll|frozen|overlap|draft|Version|source/i.test(
          error.message
        ))
    )
      return null;
    throw error;
  }
}
export async function evaluationDto(
  ctx: HrContext,
  e: EvaluationRow
): Promise<WorkLimitEvaluation> {
  const fresh = await freshEvaluation(e),
    [exception] = await db()
      .select({ id: exceptions.id })
      .from(exceptions)
      .where(
        and(
          eq(exceptions.companyId, ctx.companyId),
          eq(exceptions.evaluationId, e.id)
        )
      );
  const p = JSON.parse(e.resultJson) as WorkLimitPreview;
  return {
    ...p,
    id: e.id,
    createdAt: e.createdAt,
    sourceFingerprint: e.sourceFingerprint,
    sourceCurrent: !!fresh?.current,
    canRequestException:
      ctx.userId === e.actorId &&
      !!fresh?.current &&
      p.status === 'blocked' &&
      !exception,
    exceptionId: exception?.id ?? null,
  };
}
export async function getEvaluation(ctx: HrContext, id: string) {
  const value = await evaluationDto(ctx, await readableEvaluation(ctx, id));
  await readableEvaluation(ctx, id);
  return value;
}
export async function exceptionDto(
  ctx: HrContext,
  p: Awaited<ReturnType<typeof readableException>>
): Promise<WorkLimitException> {
  const e = await evaluationDto(ctx, p.evaluation),
    x = p.exception;
  const canReview =
    ctx.permissions.includes('work_limits.review') &&
    ctx.userId !== x.requestedBy &&
    !e.targets.some((t) => t.personId === ctx.personId) &&
    x.status === 'pending' &&
    e.sourceCurrent;
  const [actors, validReviewers = []] = await readBatch<
    [Array<{ name: string }>, Array<{ id: string }>?]
  >([
    db()
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, x.requestedBy)),
    ...(x.reviewedBy
      ? [
          db()
            .select({ id: exceptions.id })
            .from(exceptions)
            .where(
              and(
                eq(exceptions.id, x.id),
                reviewerCondition(
                  ctx,
                  x.reviewedBy,
                  e.targets.map((t) => t.personId)
                )
              )
            ),
        ]
      : []),
  ]);
  const actor = actors[0],
    validReviewer = validReviewers[0];
  const canExecute =
    ctx.userId === x.requestedBy &&
    x.status === 'approved' &&
    e.sourceCurrent &&
    !!validReviewer &&
    x.reviewedBy !== x.requestedBy;
  return {
    id: x.id,
    version: x.version,
    evaluationId: e.id,
    status: x.status as WorkLimitException['status'],
    sourceCurrent: e.sourceCurrent,
    requestedBy: x.requestedBy,
    requestedByName: actor?.name ?? x.requestedBy,
    reason: x.reason,
    reviewReason: x.reviewReason,
    reviewedBy: x.reviewedBy,
    createdAt: x.createdAt,
    reviewedAt: x.reviewedAt,
    consumedAt: x.consumedAt,
    canReview,
    canCancel:
      ctx.userId === x.requestedBy &&
      ['pending', 'approved'].includes(x.status),
    canExecute,
    evaluation: e,
    authorization: canExecute
      ? { evaluationId: e.id, exceptionId: x.id }
      : null,
  };
}
export async function getException(ctx: HrContext, id: string) {
  const value = await exceptionDto(ctx, await readableException(ctx, id));
  await readableException(ctx, id);
  return value;
}
export async function previewOperation(ctx: HrContext, raw: unknown) {
  const data = z.object({ operation: operationSchema }).strict().parse(raw);
  const intent = await prepareWorkLimitIntent(ctx, data.operation),
    plan = await prepareWorkLimitPlan(ctx, {
      operation: intent.operation,
      changes: intent.changes,
    });
  const preview = plan.preview;
  if (preview.operation.action === 'time.save' && !preview.operation.data.id)
    preview.targets = preview.targets.map((t) => ({ ...t, timesheetId: null }));
  return preview;
}
export async function evaluationCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
) {
  await current(ctx);
  if (action === 'evaluation.create') {
    const data = z
        .object({ operation: operationSchema, idempotencyKey: key })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const intent = await prepareWorkLimitIntent(ctx, data.operation),
      plan = await prepareWorkLimitPlan(ctx, {
        operation: intent.operation,
        changes: intent.changes,
      }),
      evaluationId = getUuid();
    return persist(ctx, action, data, { id: evaluationId, version: 1 }, (q) => [
      ...intent.guards(q, plan.preview.targets),
      ...plan.before(q),
      sourceGuard(ctx, plan.source.days),
      q.insert(evaluations).values({
        id: evaluationId,
        companyId: ctx.companyId,
        actorId: ctx.userId,
        action: intent.operation.action,
        operationJson: JSON.stringify(intent.operation),
        inputFingerprint: plan.preview.inputFingerprint,
        targetsJson: JSON.stringify(plan.preview.targets),
        policyId: plan.policy?.id ?? null,
        resultJson: JSON.stringify(plan.preview),
        sourceJson: JSON.stringify(plan.source),
        sourceFingerprint: plan.sourceFingerprint,
        createdAt: Date.now(),
      }),
    ]);
  }
  if (action === 'exception.request') {
    const data = z
        .object({ evaluationId: id, reason, idempotencyKey: key })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const e = await readableEvaluation(ctx, data.evaluationId),
      fresh = await freshEvaluation(e);
    if (e.actorId !== ctx.userId)
      throw new HrError(
        'Only the evaluation requester may request an exception.',
        403
      );
    if (!fresh?.current || fresh.plan.preview.status !== 'blocked')
      throw new WorkLimitError('work_limit_source_changed');
    const exceptionId = getUuid();
    return persist(ctx, action, data, { id: exceptionId, version: 1 }, (q) => [
      ...fresh.intent.guards(q, fresh.plan.preview.targets),
      ...fresh.plan.before(q),
      sourceGuard(ctx, fresh.plan.source.days),
      q.insert(exceptions).values({
        id: exceptionId,
        companyId: ctx.companyId,
        evaluationId: e.id,
        requestedBy: ctx.userId,
        reason: data.reason,
        createdAt: Date.now(),
      }),
    ]);
  }
  if (action === 'exception.review') {
    assertPermission(ctx, 'work_limits.review');
    const data = z
        .object({
          id,
          version,
          decision: z.enum(['approved', 'rejected']),
          reason,
          idempotencyKey: key,
        })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const p = await readableException(ctx, data.id),
      targets = JSON.parse(p.evaluation.targetsJson) as WorkLimitTarget[];
    if (
      p.exception.requestedBy === ctx.userId ||
      targets.some((t) => t.personId === ctx.personId)
    )
      throw new HrError(
        'You cannot approve or reject your own work-limit exception.',
        403
      );
    if (
      p.exception.status !== 'pending' ||
      p.exception.version !== data.version
    )
      throw new WorkLimitError('work_limit_source_changed');
    const fresh = await freshEvaluation(p.evaluation);
    if (!fresh?.current) throw new WorkLimitError('work_limit_source_changed');
    return persist(
      ctx,
      action,
      data,
      { id: data.id, version: data.version + 1 },
      (q) => [
        ...fresh.intent.guards(q, fresh.plan.preview.targets),
        ...fresh.plan.before(q),
        sourceGuard(ctx, fresh.plan.source.days),
        limitGuard(
          ctx,
          and(
            sql`exists(select 1 from ${exceptions} where ${exceptions.id}=${data.id} and ${exceptions.companyId}=${ctx.companyId} and ${exceptions.version}=${data.version} and ${exceptions.status}='pending')`,
            reviewerCondition(
              ctx,
              ctx.userId,
              targets.map((t) => t.personId)
            )
          )!
        ),
        q
          .update(exceptions)
          .set({
            status: data.decision,
            version: data.version + 1,
            reviewedBy: ctx.userId,
            reviewReason: data.reason,
            reviewedAt: Date.now(),
          })
          .where(eq(exceptions.id, data.id)),
      ]
    );
  }
  if (action === 'exception.cancel') {
    const data = z
        .object({ id, version, reason, idempotencyKey: key })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const p = await readableException(ctx, data.id);
    if (p.exception.requestedBy !== ctx.userId)
      throw new HrError(
        'Only the requester may cancel this work-limit exception.',
        403
      );
    return persist(
      ctx,
      action,
      data,
      { id: data.id, version: data.version + 1 },
      (q) => [
        limitGuard(
          ctx,
          sql`exists(select 1 from ${exceptions} where ${exceptions.id}=${data.id} and ${exceptions.companyId}=${ctx.companyId} and ${exceptions.version}=${data.version} and ${exceptions.status} in ('pending','approved'))`
        ),
        q
          .update(exceptions)
          .set({
            status: 'cancelled',
            version: data.version + 1,
            reviewReason: data.reason,
          })
          .where(eq(exceptions.id, data.id)),
      ]
    );
  }
  throw new HrError('Unknown work-limit action.');
}
