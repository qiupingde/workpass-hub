import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  hrOperationReceipt,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import {
  hrWorkLimitEvaluation as evaluations,
  hrWorkLimitException as exceptions,
} from '@/config/db/hr-work-limit-schema';
import { user } from '@/config/db/schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkLimitConfiguration,
  WorkLimitEvaluationSummary,
  WorkLimitExceptionSummary,
  WorkLimitMutationResult,
  WorkLimitTarget,
  WorkLimitUsage,
} from '@/config/hr/work-limits';

import { assertPermission, HrError } from '../core';
import { timesheetReadCondition } from '../time-access';
import { evaluationReadCondition, receiptAccess } from './access';
import {
  evaluationCommand,
  getEvaluation,
  getException,
  previewOperation,
} from './evaluations';
import { countedStatuses, makeWindowDeltas } from './math';
import { listWorkLimitPolicies, workLimitPolicyCommand } from './policies';
import {
  companyTimezone,
  current,
  currentPolicy,
  id,
  key,
  paging,
  policyDto,
  WorkLimitError,
} from './shared';
import { windowTotals } from './source';

export async function getWorkLimits(
  ctx: HrContext,
  raw: Record<string, unknown> | URLSearchParams
): Promise<unknown> {
  const p = raw instanceof URLSearchParams ? Object.fromEntries(raw) : raw;
  const view = String(p.view ?? 'configuration');
  // Precise detail handlers revalidate current membership and scope before
  // reading and immediately before returning; do not add a third identical read.
  if (view === 'evaluation') return getEvaluation(ctx, id.parse(p.id));
  if (view === 'exception') return getException(ctx, id.parse(p.id));
  await current(ctx);
  if (view === 'configuration') {
    const policy = await currentPolicy(ctx);
    const result: WorkLimitConfiguration = {
      companyId: ctx.companyId,
      userId: ctx.userId,
      personId: ctx.personId ?? null,
      timezone: await companyTimezone(ctx),
      status: policy ? 'configured' : 'not_configured',
      policy: policy ? policyDto(policy) : null,
      canManage: ctx.permissions.includes('work_limits.manage'),
      canReview: ctx.permissions.includes('work_limits.review'),
      canEvaluate: ctx.permissions.includes('time.write'),
      limits: { maxRules: 6, maxChanges: 64, pageSize: 50 },
    };
    await current(ctx);
    return result;
  }
  if (view === 'policies') return listWorkLimitPolicies(ctx, p);
  if (view === 'receipt') {
    const [r] = await db()
      .select()
      .from(hrOperationReceipt)
      .where(
        and(
          eq(hrOperationReceipt.companyId, ctx.companyId),
          eq(hrOperationReceipt.requestKey, key.parse(p.requestKey)),
          eq(hrOperationReceipt.actorId, ctx.userId)
        )
      );
    if (!r) return { found: false };
    if (!r.action.startsWith('work_limit.'))
      throw new HrError('Work-limit receipt not found.', 404);
    const result = JSON.parse(r.resultJson) as WorkLimitMutationResult,
      action = r.action.slice('work_limit.'.length);
    await receiptAccess(ctx, action, result.id);
    return { found: true, action, result };
  }
  if (view === 'usage') {
    const [time] = await db()
      .select()
      .from(hrTimesheet)
      .where(
        and(
          timesheetReadCondition(ctx),
          eq(hrTimesheet.id, id.parse(p.timesheetId))
        )
      );
    if (!time) throw new HrError('Record not found in this company', 404);
    const policy = await currentPolicy(ctx),
      dto = policy ? policyDto(policy) : null,
      statuses = dto ? countedStatuses(dto.definition.enforcementStage) : [];
    const windows = dto
      ? makeWindowDeltas(dto.definition, [
          {
            before: { ...time, status: time.status as 'draft' },
            after: { ...time, status: time.status as 'draft' },
          },
        ])
      : [];
    const totals = await windowTotals(ctx, statuses, windows);
    await current(ctx);
    const [still] = await db()
      .select({ id: hrTimesheet.id })
      .from(hrTimesheet)
      .where(and(timesheetReadCondition(ctx), eq(hrTimesheet.id, time.id)));
    if (!still) throw new HrError('Record not found in this company', 404);
    const result: WorkLimitUsage = {
      companyId: ctx.companyId,
      timesheetId: time.id,
      personId: time.personId,
      timezone: await companyTimezone(ctx),
      status: dto ? 'configured' : 'not_configured',
      policy: dto,
      countedStatuses: [...statuses],
      windows: windows.map((w, i) => ({
        window: w.window,
        metric: w.metric,
        startDate: w.startDate,
        endDate: w.endDate,
        maxMinutes: w.maxMinutes,
        mode: w.mode,
        currentMinutes: totals[i],
        overByMinutes: Math.max(0, totals[i] - w.maxMinutes),
      })),
    };
    return result;
  }
  if (view === 'evaluations' || view === 'exceptions') {
    const { page, pageSize } = paging.parse(p),
      scope = p.scope ?? 'mine';
    if (!['mine', 'review'].includes(String(scope)))
      throw new HrError('Invalid work-limit scope.');
    if (scope === 'review') assertPermission(ctx, 'work_limits.review');
    const where = and(
      evaluationReadCondition(ctx),
      scope === 'mine' ? eq(evaluations.actorId, ctx.userId) : undefined,
      p.status && view === 'exceptions'
        ? eq(exceptions.status, String(p.status))
        : undefined
    );
    const brief = (json: string) => {
      const targets = JSON.parse(json) as WorkLimitTarget[];
      return {
        targetCount: targets.length,
        people: [
          ...new Map(
            targets.map((t) => [
              t.personId,
              { id: t.personId, name: t.personName },
            ])
          ).values(),
        ].slice(0, 3),
      };
    };
    const recheck = async (ids: string[]) => {
      await current(ctx);
      if (!ids.length) return;
      const allowed = await db()
        .select({ id: evaluations.id })
        .from(evaluations)
        .where(
          and(
            evaluationReadCondition(ctx),
            sql`${evaluations.id} in(select value from json_each(${JSON.stringify(ids)}))`
          )
        );
      if (allowed.length !== new Set(ids).size)
        throw new WorkLimitError('work_limit_source_changed');
    };
    if (view === 'evaluations') {
      const [count] = await db()
        .select({ total: sql<number>`count(*)` })
        .from(evaluations)
        .where(where);
      const rows: Array<{
        id: string;
        action: string;
        status: string;
        createdAt: number;
        requestedByName: string | null;
        targetsJson: string;
      }> = await db()
        .select({
          id: evaluations.id,
          action: evaluations.action,
          status: sql<string>`json_extract(${evaluations.resultJson},'$.status')`,
          createdAt: evaluations.createdAt,
          requestedByName: user.name,
          targetsJson: evaluations.targetsJson,
        })
        .from(evaluations)
        .leftJoin(user, eq(user.id, evaluations.actorId))
        .where(where)
        .orderBy(desc(evaluations.createdAt), desc(evaluations.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      const items: WorkLimitEvaluationSummary[] = rows.map((e) => ({
        id: e.id,
        action: e.action as WorkLimitEvaluationSummary['action'],
        status: e.status as WorkLimitEvaluationSummary['status'],
        createdAt: e.createdAt,
        requestedByName: e.requestedByName ?? '',
        ...brief(e.targetsJson),
        sourceCurrent: null,
      }));
      await recheck(rows.map((e) => e.id));
      return { items, total: Number(count.total), page, pageSize };
    }
    const [count] = await db()
      .select({ total: sql<number>`count(*)` })
      .from(exceptions)
      .innerJoin(evaluations, eq(evaluations.id, exceptions.evaluationId))
      .where(where);
    const rows: Array<{
      id: string;
      evaluationId: string;
      version: number;
      action: string;
      status: string;
      createdAt: number;
      requestedByName: string | null;
      targetsJson: string;
    }> = await db()
      .select({
        id: exceptions.id,
        evaluationId: evaluations.id,
        version: exceptions.version,
        action: evaluations.action,
        status: exceptions.status,
        createdAt: exceptions.createdAt,
        requestedByName: user.name,
        targetsJson: evaluations.targetsJson,
      })
      .from(exceptions)
      .innerJoin(evaluations, eq(evaluations.id, exceptions.evaluationId))
      .leftJoin(user, eq(user.id, exceptions.requestedBy))
      .where(where)
      .orderBy(desc(exceptions.createdAt), desc(exceptions.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const items: WorkLimitExceptionSummary[] = rows.map((e) => ({
      id: e.id,
      evaluationId: e.evaluationId,
      version: e.version,
      action: e.action as WorkLimitExceptionSummary['action'],
      status: e.status as WorkLimitExceptionSummary['status'],
      createdAt: e.createdAt,
      requestedByName: e.requestedByName ?? '',
      ...brief(e.targetsJson),
      sourceCurrent: null,
    }));
    await recheck(rows.map((e) => e.evaluationId));
    return { items, total: Number(count.total), page, pageSize };
  }
  throw new HrError('Unknown work-limit view.');
}
export async function workLimitCommand(
  ctx: HrContext,
  action: string,
  raw: unknown
): Promise<unknown> {
  // Each delegated command starts with current-context validation; do not
  // duplicate that read here before calling the exact same guarded handler.
  if (action.startsWith('policy.'))
    return workLimitPolicyCommand(ctx, action, raw);
  if (action === 'preview') return previewOperation(ctx, raw);
  return evaluationCommand(ctx, action, raw);
}
