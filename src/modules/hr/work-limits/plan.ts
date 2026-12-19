import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrAuditLog, hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import {
  hrWorkLimitEvaluation as evaluations,
  hrWorkLimitException as exceptions,
  hrWorkLimitPolicy,
} from '@/config/db/hr-work-limit-schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkLimitAuthorization,
  WorkLimitOperation,
  WorkLimitPreview,
  WorkLimitTarget,
  WorkLimitWarning,
  WorkLimitWindowDelta,
} from '@/config/hr/work-limits';
import { getUuid } from '@/lib/hash';

import { assertPermission, auditLogValues, HrError } from '../core';
import { readBatch } from '../read-batch';
import { countedStatuses, evaluateWindow, makeWindowDeltas } from './math';
import {
  cleanOperation,
  current,
  hash,
  LIMIT_EXCEEDED,
  limitGuard,
  originalPermission,
  policyCondition,
  policyDto,
  readAuthorization,
  reviewerCondition,
  WorkLimitError,
  type PolicyRow,
  type WorkLimitChange,
} from './shared';
import {
  dayVersionCondition,
  dayVersionQuery,
  windowDays,
  windowSum,
  windowTotalQuery,
  workLimitRevisionSteps,
  type WorkLimitDayVersion,
} from './source';

export type { WorkLimitChange } from './shared';
export interface WorkLimitSource {
  policyId: string | null;
  policyVersion: number | null;
  timezone: string;
  days: WorkLimitDayVersion[];
  actor: { membershipId: string; role: string; personId: string | null };
  targets: Array<{ id: string; version: number | null }>;
}
async function authorizationRows(
  ctx: HrContext,
  operation: WorkLimitOperation,
  authorization: WorkLimitAuthorization
) {
  const auth = readAuthorization(authorization)!;
  const [pair] = await db()
    .select({ evaluation: evaluations, exception: exceptions })
    .from(evaluations)
    .innerJoin(exceptions, eq(exceptions.evaluationId, evaluations.id))
    .where(
      and(
        eq(evaluations.id, auth.evaluationId),
        eq(evaluations.companyId, ctx.companyId),
        eq(exceptions.companyId, ctx.companyId),
        eq(exceptions.id, auth.exceptionId)
      )
    );
  if (
    !pair ||
    pair.evaluation.actorId !== ctx.userId ||
    pair.exception.requestedBy !== ctx.userId ||
    pair.exception.status !== 'approved' ||
    pair.evaluation.inputFingerprint !== hash(cleanOperation(operation))
  )
    throw new WorkLimitError('work_limit_source_changed');
  return pair;
}
export async function workLimitTargetIds(
  ctx: HrContext,
  operation: WorkLimitOperation,
  authorization?: WorkLimitAuthorization
): Promise<string[] | undefined> {
  if (!authorization) return undefined;
  await current(ctx);
  assertPermission(ctx, originalPermission(operation.action));
  const { evaluation } = await authorizationRows(ctx, operation, authorization);
  return (JSON.parse(evaluation.targetsJson) as WorkLimitTarget[]).map(
    (t) => t.timesheetId!
  );
}
/** The caller owns all original row/scope guards and places this around the whole unit. */
export async function prepareWorkLimitPlan(
  ctx: HrContext,
  input: {
    operation: WorkLimitOperation;
    changes: WorkLimitChange[];
    authorization?: WorkLimitAuthorization;
    requestKey?: string;
  }
) {
  await current(ctx);
  const operation = cleanOperation(input.operation),
    changes = input.changes;
  if (
    !changes.length ||
    changes.length > 64 ||
    new Set(changes.map((c) => (c.after ?? c.before)!.id)).size !==
      changes.length
  )
    throw new Error(
      'A work-limit operation needs 1 to 64 distinct timesheets.'
    );
  const [configuration]: Array<{ policy: PolicyRow | null; timezone: string }> =
    await db()
      .select({ policy: hrWorkLimitPolicy, timezone: hrCompany.timezone })
      .from(hrCompany)
      .leftJoin(
        hrWorkLimitPolicy,
        and(
          eq(hrWorkLimitPolicy.companyId, hrCompany.id),
          eq(hrWorkLimitPolicy.isCurrent, 1)
        )
      )
      .where(eq(hrCompany.id, ctx.companyId));
  if (!configuration) throw new HrError('Company access denied', 403);
  const { policy, timezone } = configuration;
  const dto = policy ? policyDto(policy) : null;
  const statuses = policy
    ? countedStatuses(dto!.definition.enforcementStage)
    : [];
  const windows: WorkLimitWindowDelta[] = [];
  if (policy) {
    const combined = new Map<string, WorkLimitWindowDelta>();
    for (let offset = 0; offset < changes.length; offset += 10) {
      for (const w of makeWindowDeltas(
        dto!.definition,
        changes.slice(offset, offset + 10)
      )) {
        const k = JSON.stringify([w.personId, w.window, w.metric, w.startDate]),
          old = combined.get(k);
        combined.set(
          k,
          old
            ? {
                ...w,
                previousContributionMinutes:
                  old.previousContributionMinutes +
                  w.previousContributionMinutes,
                proposedContributionMinutes:
                  old.proposedContributionMinutes +
                  w.proposedContributionMinutes,
                deltaMinutes: old.deltaMinutes + w.deltaMinutes,
              }
            : w
        );
      }
    }
    windows.push(
      ...[...combined.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, w]) => w)
    );
  }
  const affected = changes.map((c) => ({
      personId: (c.after ?? c.before)!.personId,
      date: (c.after ?? c.before)!.date,
    })),
    covered = windows.length ? windowDays(windows) : affected;
  const [beforeDays, totalRows, afterDays, people] = await readBatch<
    [
      WorkLimitDayVersion[],
      Array<{ index: number; minutes: number }>,
      WorkLimitDayVersion[],
      Array<{ id: string; name: string }>,
    ]
  >([
    dayVersionQuery(ctx, covered),
    windowTotalQuery(ctx, statuses, windows),
    dayVersionQuery(ctx, covered),
    db()
      .select({ id: hrPerson.id, name: hrPerson.fullName })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          sql`${hrPerson.id} in(select value from json_each(${JSON.stringify([...new Set(affected.map((d) => d.personId))])}))`
        )
      ),
  ]);
  const totals = totalRows
    .sort((a, b) => a.index - b.index)
    .map((r) => Number(r.minutes));
  if (hash(beforeDays) !== hash(afterDays))
    throw new WorkLimitError('work_limit_source_changed');
  const names = new Map(people.map((p) => [p.id, p.name]));
  if (names.size !== new Set(affected.map((d) => d.personId)).size)
    throw new WorkLimitError('work_limit_source_changed');
  const snapshot = (s: WorkLimitChange['before'] | WorkLimitChange['after']) =>
    s
      ? {
          id: s.id,
          personId: s.personId,
          date: s.date,
          normalMinutes: s.normalMinutes,
          otMinutes: s.otMinutes,
          status: s.status,
        }
      : null;
  const targets: WorkLimitTarget[] = changes.map((c) => {
    const s = (c.after ?? c.before)!;
    return {
      timesheetId: s.id,
      personId: s.personId,
      personName: names.get(s.personId)!,
      siteId: s.siteId,
      date: s.date,
      beforeVersion: c.before?.version ?? null,
      before: snapshot(c.before),
      after: snapshot(c.after),
    };
  });
  const assessments = windows.map((w, i) => ({
    ...w,
    personName: names.get(w.personId)!,
    ...evaluateWindow(w, totals[i], w.deltaMinutes),
  }));
  const source: WorkLimitSource = {
    policyId: policy?.id ?? null,
    policyVersion: policy?.version ?? null,
    timezone,
    days: beforeDays,
    actor: {
      membershipId: ctx.membershipId,
      role: ctx.role,
      personId: ctx.personId ?? null,
    },
    targets: targets.map((t) => ({
      id: t.timesheetId!,
      version: t.beforeVersion,
    })),
  };
  const sourceFingerprint = hash(source),
    inputFingerprint = hash(operation);
  const preview: WorkLimitPreview = {
    companyId: ctx.companyId,
    timezone,
    status: !policy
      ? 'not_configured'
      : assessments.some((a) => a.outcome === 'blocked')
        ? 'blocked'
        : assessments.some((a) => a.outcome === 'warning')
          ? 'warning'
          : 'allowed',
    policy: dto,
    countedStatuses: [...statuses],
    operation,
    inputFingerprint,
    targets,
    assessments,
    evaluatedAt: Date.now(),
    canCreateEvaluation: ctx.permissions.includes(
      originalPermission(operation.action)
    ),
  };
  const pair = input.authorization
    ? await authorizationRows(ctx, operation, input.authorization)
    : null;
  if (
    pair &&
    (!input.requestKey ||
      input.requestKey.length < 8 ||
      input.requestKey.length > 120)
  )
    throw new WorkLimitError('work_limit_source_changed');
  if (
    pair &&
    (pair.evaluation.sourceFingerprint !== sourceFingerprint ||
      pair.exception.reviewedBy === ctx.userId ||
      !pair.exception.reviewedBy)
  )
    throw new WorkLimitError('work_limit_source_changed');
  const approved = pair
    ? (JSON.parse(pair.evaluation.resultJson) as WorkLimitPreview).assessments
    : [];
  const postWindows = windows.map((w) => ({
    ...w,
    approvedMaximum: pair
      ? (approved.find(
          (a) =>
            a.personId === w.personId &&
            a.window === w.window &&
            a.metric === w.metric &&
            a.startDate === w.startDate
        )?.proposedMinutes ?? -1)
      : null,
  }));
  const policyRequire = policyCondition(ctx, policy),
    timezoneRequire = sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.timezone}=${timezone})`;
  const auditId = getUuid();
  const warningsSql = sql`(select coalesce(json_group_array(json_object('personId',json_extract(w.value,'$.personId'),'window',json_extract(w.value,'$.window'),'metric',json_extract(w.value,'$.metric'),'startDate',json_extract(w.value,'$.startDate'),'endDate',json_extract(w.value,'$.endDate'),'maxMinutes',json_extract(w.value,'$.maxMinutes'),'previousMinutes',json_extract(w.value,'$.previousMinutes'),'proposedMinutes',json_extract(w.value,'$.proposedMinutes'),'overByMinutes',json_extract(w.value,'$.proposedMinutes')-json_extract(w.value,'$.maxMinutes'))),'[]') from ${hrAuditLog} wl_a,json_each(wl_a.after_json) w where wl_a.id=${auditId} and wl_a.company_id=${ctx.companyId} and json_extract(w.value,'$.mode')='warn' and json_extract(w.value,'$.proposedMinutes')>json_extract(w.value,'$.previousMinutes') and json_extract(w.value,'$.proposedMinutes')>json_extract(w.value,'$.maxMinutes'))`;
  const before = (q: any): AtomicStep[] => [
    limitGuard(ctx, and(policyRequire, timezoneRequire)!),
    pair &&
      limitGuard(
        ctx,
        and(
          dayVersionCondition(ctx, source.days),
          sql`exists(select 1 from ${exceptions} where ${exceptions.id}=${pair.exception.id} and ${exceptions.companyId}=${ctx.companyId} and ${exceptions.version}=${pair.exception.version} and ${exceptions.status}='approved' and ${exceptions.requestedBy}=${ctx.userId})`,
          reviewerCondition(
            ctx,
            pair.exception.reviewedBy!,
            targets.map((t) => t.personId)
          )
        )!
      ),
  ];
  const after = (q: any): AtomicStep[] => [
    policy &&
      limitGuard(
        ctx,
        sql`not exists(select 1 from json_each(${JSON.stringify(postWindows)}) w where json_extract(w.value,'$.deltaMinutes')>0 and json_extract(w.value,'$.mode')='block' and ${windowSum(ctx, statuses)}>case when json_extract(w.value,'$.approvedMaximum') is not null then json_extract(w.value,'$.approvedMaximum') else json_extract(w.value,'$.maxMinutes') end)`,
        LIMIT_EXCEEDED,
        'cpfNumber'
      ),
    policy &&
      q.insert(hrAuditLog).values({
        ...auditLogValues(ctx, {
          entityType: 'workLimit',
          entityId: pair?.exception.id ?? targets[0].timesheetId!,
          action: `work_limit.${operation.action}`,
          sensitivity: 'work_limit',
        }),
        id: auditId,
        afterJson: sql`(select json_group_array(json_object('personId',json_extract(w.value,'$.personId'),'window',json_extract(w.value,'$.window'),'metric',json_extract(w.value,'$.metric'),'startDate',json_extract(w.value,'$.startDate'),'endDate',json_extract(w.value,'$.endDate'),'maxMinutes',json_extract(w.value,'$.maxMinutes'),'mode',json_extract(w.value,'$.mode'),'previousMinutes',${windowSum(ctx, statuses)}-json_extract(w.value,'$.deltaMinutes'),'proposedMinutes',${windowSum(ctx, statuses)})) from json_each(${JSON.stringify(windows)}) w)`,
      }),
    policy &&
      input.requestKey &&
      q
        .update(hrOperationReceipt)
        .set({
          resultJson: sql`json_set(${hrOperationReceipt.resultJson},'$.workLimitWarnings',json(${warningsSql}))`,
        })
        .where(
          and(
            eq(hrOperationReceipt.companyId, ctx.companyId),
            eq(hrOperationReceipt.actorId, ctx.userId),
            eq(hrOperationReceipt.requestKey, input.requestKey)
          )
        ),
    ...workLimitRevisionSteps(q, ctx, affected),
    pair &&
      q
        .update(exceptions)
        .set({
          status: 'consumed',
          version: sql`${exceptions.version}+1`,
          consumedAt: Date.now(),
          consumedRequestKey:
            input.requestKey ??
            String(input.operation.data.idempotencyKey ?? ''),
        })
        .where(
          and(
            eq(exceptions.id, pair.exception.id),
            eq(exceptions.companyId, ctx.companyId)
          )
        ),
  ];
  const result = async <T extends object>(
    value: T
  ): Promise<T & { workLimitWarnings?: WorkLimitWarning[] }> => {
    if (!policy || 'workLimitWarnings' in value) return value;
    try {
      const [r] = await db()
        .select({ warnings: warningsSql })
        .from(hrAuditLog)
        .where(
          and(
            eq(hrAuditLog.companyId, ctx.companyId),
            eq(hrAuditLog.id, auditId)
          )
        );
      if (!r) return value;
      return {
        ...value,
        workLimitWarnings: JSON.parse(String(r.warnings)) as WorkLimitWarning[],
      };
    } catch {
      throw new HrError(
        'The operation was committed, but its receipt could not be read. Retry the same request.',
        503
      );
    }
  };
  return {
    before,
    after,
    result,
    preview,
    source,
    sourceFingerprint,
    policy,
    windows,
  };
}
