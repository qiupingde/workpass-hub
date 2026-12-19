import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrAuditLog, hrPerson } from '@/config/db/hr-core-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type {
  TimeBatchIssue,
  TimeBatchUnitResult,
} from '@/config/hr/time-batches';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { auditLogValues, HrError } from '../core';
import { prepareTimeSave, prepareTimeSubmit } from '../operations/time-plan';
import { operationAuditScope } from '../operations/write';
import { prepareWorkLimitPlan } from '../work-limits/plan';
import {
  authorizationSchema,
  cleanOperation,
  LIMIT_CHANGED,
  LIMIT_EXCEEDED,
} from '../work-limits/shared';
import { candidatePeople, unitDto } from './reads';
import {
  batches,
  batchGuard,
  changed,
  checkVersion,
  current,
  date,
  effective,
  guard,
  hash,
  id,
  identity,
  inputHash,
  issue,
  items,
  key,
  limits,
  load,
  override,
  persist,
  previous,
  rows,
  scopeCondition,
  search,
  template,
  unitRows,
  unitUnwritten,
  validateRows,
  version,
  withTimeBatchSession,
  writer,
  type Batch,
  type Row,
} from './shared';

const selection = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('explicit'),
      personIds: z.array(id).min(1).max(1000),
    })
    .strict(),
  z
    .object({
      mode: z.literal('all_matching'),
      search,
      excludedPersonIds: z.array(id).max(1000),
    })
    .strict(),
]);
const createInput = z
  .object({
    siteId: id,
    date,
    selection,
    template: template.nullable(),
    idempotencyKey: key,
  })
  .strict();
const unitInput = identity
  .extend({
    unitId: id,
    unitRevision: version,
    expectedInputHash: z.string().length(64),
    workLimitAuthorization: authorizationSchema.optional(),
  })
  .strict();
const updated = (b: Batch, extra: Record<string, unknown> = {}) => ({
  version: b.version + 1,
  updatedAt: Date.now(),
  ...extra,
});
const itemChange = (r: Row, extra: Record<string, unknown> = {}) => ({
  version: r.item.version + 1,
  updatedAt: Date.now(),
  ...extra,
});
const rowGuard = (ctx: HrContext, b: Batch, r: Row) =>
  guard(
    ctx,
    sql`exists(select 1 from ${items} where ${items.id}=${r.item.id} and ${items.batchId}=${b.id} and ${items.companyId}=${ctx.companyId} and ${items.version}=${r.item.version})`
  );

async function create(ctx: HrContext, raw: unknown) {
  const data = createInput.parse(raw),
    prior = await previous(ctx, 'batch.create', data);
  if (prior) return prior;
  let ids: string[];
  if (data.selection.mode === 'explicit') {
    if (
      new Set(data.selection.personIds).size !== data.selection.personIds.length
    )
      throw new HrError('Duplicate batch employees are not allowed.');
    const candidates: { id: string }[] = await db()
      .select({ id: hrPerson.id })
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.companyId, ctx.companyId),
          sql`${hrPerson.id} in (select value from json_each(${JSON.stringify(data.selection.personIds)}))`,
          scopeCondition(ctx, sql`${hrPerson.id}`, data.siteId, data.date)
        )
      );
    ids = candidates.map((r) => r.id);
    if (ids.length !== data.selection.personIds.length)
      throw new HrError(
        'Selected employees are outside this site and date scope.',
        403
      );
  } else {
    const candidates = await candidatePeople(
      ctx,
      data.siteId,
      data.date,
      data.selection.search
    );
    if (candidates.length > limits.maxPeople)
      throw new HrError(
        'Too many employees. Narrow the selection before creating a batch.'
      );
    const excluded = data.selection.excludedPersonIds;
    if (
      new Set(excluded).size !== excluded.length ||
      excluded.some((x) => !candidates.some((p: { id: string }) => p.id === x))
    )
      throw new HrError(
        'Excluded employees must belong to the selected candidate set.'
      );
    ids = candidates
      .filter((p: { id: string }) => !excluded.includes(p.id))
      .map((p: { id: string }) => p.id);
  }
  if (!ids.length) throw new HrError('Select at least one employee.');
  ids.sort();
  const batchId = getUuid(),
    now = Date.now(),
    seeds = ids.map((personId, ordinal) => ({
      id: getUuid(),
      personId,
      ordinal,
      plannedTimesheetId: getUuid(),
    }));
  return persist(
    ctx,
    'batch.create',
    data,
    { id: batchId, version: 1 },
    (q) => [
      guard(
        ctx,
        sql`not exists(select 1 from json_each(${JSON.stringify(ids)}) chosen where not (${scopeCondition(ctx, sql`chosen.value`, data.siteId, data.date)}))`,
        'Selected employees are outside this site and date scope.'
      ),
      q.insert(batches).values({
        id: batchId,
        companyId: ctx.companyId,
        siteId: data.siteId,
        date: data.date,
        createdBy: ctx.userId,
        templateJson: JSON.stringify(data.template),
        selectionJson: JSON.stringify(data.selection),
        selectionHash: hash(ids),
        selectedCount: ids.length,
        createdAt: now,
        updatedAt: now,
      }),
      q.insert(items).select(
        q
          .select({
            id: sql`json_extract(seed.value,'$.id')`,
            companyId: sql`${ctx.companyId}`,
            batchId: sql`${batchId}`,
            personId: sql`json_extract(seed.value,'$.personId')`,
            ordinal: sql`json_extract(seed.value,'$.ordinal')`,
            version: sql`1`,
            plannedTimesheetId: sql`json_extract(seed.value,'$.plannedTimesheetId')`,
            overrideJson: sql`'{}'`,
            excluded: sql`0`,
            issuesJson: sql`'[]'`,
            validationRevision: sql`0`,
            targetTimesheetId: sql`null`,
            targetTimesheetVersion: sql`null`,
            stage: sql`'input'`,
            updatedAt: sql`${now}`,
          })
          .from(sql`json_each(${JSON.stringify(seeds)}) seed`)
      ),
    ]
  );
}
async function update(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({
        template: template.nullable().optional(),
        items: z
          .array(
            z
              .object({
                itemId: id,
                version,
                override: override.optional(),
                excluded: z.boolean().optional(),
              })
              .strict()
          )
          .max(50)
          .optional(),
      })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'batch.update', data);
  if (prior) return prior;
  if (data.template === undefined && !data.items?.length)
    throw new HrError('No batch changes were provided.');
  const b = await load(ctx, data.id);
  checkVersion(b, data.version);
  const changes = data.items ?? [],
    all = changes.length
      ? await rows(ctx, b, { ids: changes.map((r) => r.itemId) })
      : [];
  if (new Set(changes.map((r) => r.itemId)).size !== changes.length)
    throw new HrError('Duplicate batch items are not allowed.');
  const plans = changes.map((change) => {
    const r = all.find((r) => r.item.id === change.itemId);
    if (!r) throw new HrError('Time batch item not found.', 404);
    if (r.item.version !== change.version || r.item.targetTimesheetId)
      throw new HrError(
        'Generated time must be edited in its original record.',
        409
      );
    if (r.unitFrozen)
      throw new HrError(
        'This unit has generated time. Its excluded slots are locked; create another batch for additional employees.',
        409
      );
    if (
      !r.allowed &&
      (change.override !== undefined || change.excluded !== true)
    )
      throw new HrError('This batch item is no longer available.', 403);
    return { r, change };
  });
  return persist(
    ctx,
    'batch.update',
    data,
    { id: b.id, version: b.version + 1 },
    (q) => [
      batchGuard(ctx, b),
      ...plans.flatMap(({ r, change }) => [
        rowGuard(ctx, b, r),
        guard(ctx, unitUnwritten(ctx, b.id, r.item.ordinal)),
        change.override
          ? guard(
              ctx,
              scopeCondition(ctx, sql`${r.item.personId}`, b.siteId, b.date),
              'This batch item is no longer available.'
            )
          : undefined,
        q
          .update(items)
          .set(
            itemChange(r, {
              ...(change.override !== undefined
                ? { overrideJson: JSON.stringify(change.override) }
                : {}),
              ...(change.excluded !== undefined
                ? { excluded: change.excluded }
                : {}),
              issuesJson: '[]',
              validationRevision: 0,
            })
          )
          .where(eq(items.id, r.item.id)),
      ]),
      q
        .update(batches)
        .set(
          updated(b, {
            ...(data.template !== undefined
              ? { templateJson: JSON.stringify(data.template) }
              : {}),
            inputRevision: b.inputRevision + 1,
            previewCursor: 0,
          })
        )
        .where(eq(batches.id, b.id)),
    ]
  );
}
async function preview(ctx: HrContext, raw: unknown) {
  const data = identity
      .extend({ restart: z.boolean().optional() })
      .strict()
      .parse(raw),
    prior = await previous(ctx, 'batch.preview', data);
  if (prior) return prior;
  const b = await load(ctx, data.id);
  checkVersion(b, data.version);
  const start = data.restart ? 0 : b.previewCursor,
    part = await rows(ctx, b, { start, end: start + limits.previewPageSize }),
    results = await validateRows(ctx, b, part),
    next = start + part.length;
  return persist(
    ctx,
    'batch.preview',
    data,
    { id: b.id, version: b.version + 1 },
    (q) => [
      batchGuard(ctx, b),
      ...results.rosterGuards,
      ...part.map((r) =>
        q
          .update(items)
          .set({
            issuesJson: JSON.stringify(results.get(r.item.id) ?? []),
            validationRevision: b.inputRevision,
          })
          .where(eq(items.id, r.item.id))
      ),
      q
        .update(batches)
        .set(updated(b, { previewCursor: next }))
        .where(eq(batches.id, b.id)),
    ]
  );
}
function targetIssues(r: Row) {
  if (!r.target)
    return issue('target_missing', 'Generated time is unavailable.');
  if (r.target.version !== r.item.targetTimesheetVersion)
    return issue(
      'target_changed',
      'Generated time changed. Refresh this unit before submitting.'
    );
  if (r.target.status !== 'draft')
    return issue('target_status', 'Only draft time can be submitted.');
  return null;
}
function auditSteps(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  targetId: string,
  build: (q: any) => AtomicStep[],
  q: any
) {
  const audit = operationAuditScope(ctx, action, data, targetId),
    auditId = getUuid();
  return [
    q.insert(hrAuditLog).values({
      ...auditLogValues(ctx, {
        entityType: 'timesheet',
        entityId: targetId,
        action,
        sensitivity: 'time',
      }),
      id: auditId,
      beforeJson: audit.snapshot,
    }),
    ...build(q),
    q
      .update(hrAuditLog)
      .set({ afterJson: audit.snapshot, personId: audit.personId })
      .where(eq(hrAuditLog.id, auditId)),
  ];
}
async function executeUnit(ctx: HrContext, action: string, raw: unknown) {
  const data = unitInput.parse(raw),
    prior = await previous(ctx, action, data);
  if (prior)
    return {
      ...prior,
      outcome: prior.outcome === 'blocked' ? 'blocked' : 'replayed',
    };
  const b = await load(ctx, data.id);
  checkVersion(b, data.version);
  if (!/^u[1-9]\d{0,3}$/.test(data.unitId))
    throw new HrError('Time batch unit not found.', 404);
  const start = (Number(data.unitId.slice(1)) - 1) * limits.unitSize,
    rs = unitRows(
      await rows(ctx, b, { start, end: start + limits.unitSize }),
      data.unitId
    ),
    included = rs.filter((r) => !r.item.excluded);
  if (
    b.inputRevision !== data.unitRevision ||
    inputHash(b, rs) !== data.expectedInputHash
  )
    throw new HrError(changed, 409);
  const stage =
    action === 'unit.save'
      ? 'save'
      : action === 'unit.submit'
        ? 'submit'
        : 'refresh';
  if (!included.length)
    throw new HrError('This unit has no included employees.');
  if (stage !== 'refresh' && b.previewCursor !== b.selectedCount)
    throw new HrError('Complete the whole batch preview first.', 409);
  const validation = await validateRows(ctx, b, rs),
    errors: Array<{
      itemId: string;
      code: string;
      message: string;
      retryable: boolean;
    }> = [];
  for (const r of included) {
    const base = validation.get(r.item.id) ?? [];
    for (const v of base.filter(
      (v) =>
        v.severity === 'error' &&
        (stage !== 'refresh' || v.code === 'unavailable')
    ))
      errors.push({
        itemId: r.item.id,
        code: v.code,
        message: v.message,
        retryable: v.retryable,
      });
    if (stage === 'save' && r.item.targetTimesheetId)
      errors.push({
        itemId: r.item.id,
        code: 'already_saved',
        message: 'This unit already has generated time.',
        retryable: false,
      });
    if (stage === 'submit') {
      const v = targetIssues(r);
      if (v)
        errors.push({
          itemId: r.item.id,
          code: v.code,
          message: v.message,
          retryable: v.retryable,
        });
    }
    if (stage === 'refresh' && !r.target)
      errors.push({
        itemId: r.item.id,
        code: 'target_missing',
        message: 'Generated time is unavailable.',
        retryable: false,
      });
  }
  const fail = async (issues: typeof errors) =>
    persist(
      ctx,
      action,
      data,
      {
        id: b.id,
        version: b.version + 1,
        unitId: data.unitId,
        stage,
        outcome: 'blocked' as const,
        items: [],
        issues,
      },
      (q) => [
        batchGuard(ctx, b),
        ...rs.map((r) =>
          q
            .update(items)
            .set({
              issuesJson: JSON.stringify(
                issues
                  .filter((i) => i.itemId === r.item.id)
                  .map((i) => ({ ...i, severity: 'error' }))
              ),
              validationRevision: b.inputRevision,
            })
            .where(eq(items.id, r.item.id))
        ),
        q.update(batches).set(updated(b)).where(eq(batches.id, b.id)),
      ]
    );
  if (errors.length) return fail(errors);
  // Refresh adopts current target values, but must not erase still-applicable
  // payroll/leave blockers merely because the target version was refreshed.
  const finalValidation =
    stage === 'refresh'
      ? await validateRows(
          ctx,
          b,
          included.map((r) => ({
            ...r,
            item: {
              ...r.item,
              targetTimesheetVersion: r.target!.version,
              overrideJson: JSON.stringify({
                startTime: r.target!.startTime,
                endTime: r.target!.endTime,
                breakMinutes: r.target!.breakMinutes,
                normalMinutes: r.target!.normalMinutes,
                otMinutes: r.target!.otMinutes,
                remark: r.target!.remark,
              }),
            },
          }))
        )
      : validation;
  const mutations: Array<{
    r: Row;
    plan:
      | Awaited<ReturnType<typeof prepareTimeSave>>
      | Awaited<ReturnType<typeof prepareTimeSubmit>>;
  }> = [];
  for (const r of included) {
    if (stage === 'save')
      mutations.push({
        r,
        plan: await prepareTimeSave(
          ctx,
          {
            ...effective(b, r)!,
            personId: r.item.personId,
            siteId: b.siteId,
            date: b.date,
          },
          {
            targetId: r.item.plannedTimesheetId,
            scopeValidated: true,
            adoptionValidated: true,
          }
        ),
      });
    else if (stage === 'submit')
      mutations.push({
        r,
        plan: await prepareTimeSubmit(
          ctx,
          { id: r.target!.id, version: r.target!.version },
          { time: r.target!, scopeValidated: true, adoptionValidated: true }
        ),
      });
  }
  const result: TimeBatchUnitResult = {
    id: b.id,
    version: b.version + 1,
    unitId: data.unitId,
    stage,
    outcome: 'committed',
    items: included.map((r) => ({
      itemId: r.item.id,
      timesheetId: stage === 'save' ? r.item.plannedTimesheetId : r.target!.id,
      version:
        stage === 'save'
          ? 1
          : stage === 'submit'
            ? r.target!.version + 1
            : r.target!.version,
    })),
    issues: [],
  };
  const limit =
    stage === 'refresh'
      ? null
      : await prepareWorkLimitPlan(ctx, {
          operation: {
            action: stage === 'save' ? 'batch.unit.save' : 'batch.unit.submit',
            data,
          },
          changes: mutations.map((m) => m.plan.limitChange),
          authorization: data.workLimitAuthorization,
          requestKey: data.idempotencyKey,
        });
  try {
    const committed = await persist(ctx, action, data, result, (q) => [
      batchGuard(ctx, b),
      ...(limit?.before(q) ?? []),
      ...validation.rosterGuards,
      ...(finalValidation === validation ? [] : finalValidation.rosterGuards),
      ...included.flatMap((r) => [
        rowGuard(ctx, b, r),
        guard(
          ctx,
          scopeCondition(ctx, sql`${r.item.personId}`, b.siteId, b.date),
          'This batch item is no longer available.'
        ),
      ]),
      ...mutations.flatMap(({ plan }) =>
        auditSteps(
          ctx,
          stage === 'save' ? 'time.save' : 'time.submit',
          plan.data,
          plan.id,
          plan.build,
          q
        )
      ),
      ...(stage === 'refresh'
        ? included.map((r) =>
            guard(
              ctx,
              sql`exists(select 1 from ${hrTimesheet} where ${hrTimesheet.id}=${r.target!.id} and ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${r.item.personId} and ${hrTimesheet.version}=${r.target!.version})`
            )
          )
        : []),
      ...included.map((r) =>
        q
          .update(items)
          .set(
            itemChange(r, {
              ...(stage === 'refresh'
                ? {
                    overrideJson: JSON.stringify({
                      startTime: r.target!.startTime,
                      endTime: r.target!.endTime,
                      breakMinutes: r.target!.breakMinutes,
                      normalMinutes: r.target!.normalMinutes,
                      otMinutes: r.target!.otMinutes,
                      remark: r.target!.remark,
                    }),
                  }
                : stage === 'save'
                  ? { overrideJson: JSON.stringify(effective(b, r)) }
                  : {}),
              targetTimesheetId:
                stage === 'save' ? r.item.plannedTimesheetId : r.target!.id,
              targetTimesheetVersion:
                stage === 'save'
                  ? 1
                  : stage === 'submit'
                    ? r.target!.version + 1
                    : r.target!.version,
              stage:
                stage === 'submit' ||
                (stage === 'refresh' &&
                  ['submitted', 'approved'].includes(r.target!.status))
                  ? 'submitted'
                  : 'saved',
              issuesJson: JSON.stringify(finalValidation.get(r.item.id) ?? []),
              validationRevision: b.inputRevision,
            })
          )
          .where(eq(items.id, r.item.id))
      ),
      q.update(batches).set(updated(b)).where(eq(batches.id, b.id)),
      ...(limit?.after(q) ?? []),
    ]);
    return limit ? limit.result(committed) : committed;
  } catch (e) {
    // Never downgrade a competing successful unit; only persist a failure against the same batch CAS.
    await current(ctx);
    const latest = await load(ctx, b.id);
    if (latest.version !== b.version) throw e;
    if (
      e instanceof Error &&
      [LIMIT_EXCEEDED, LIMIT_CHANGED].includes(e.message)
    )
      return fail(
        included.map((r) => ({
          itemId: r.item.id,
          code:
            e.message === LIMIT_EXCEEDED
              ? 'work_limit_exceeded'
              : 'work_limit_source_changed',
          message: e.message,
          retryable: true,
        }))
      );
    const fresh = await rows(ctx, b, { start, end: start + limits.unitSize }),
      again = await validateRows(ctx, b, fresh),
      issues = included.flatMap((r) =>
        (again.get(r.item.id) ?? [])
          .filter((v) => v.severity === 'error')
          .map((v) => ({
            itemId: r.item.id,
            code: v.code,
            message: v.message,
            retryable: v.retryable,
          }))
      );
    if (issues.length) return fail(issues);
    throw e;
  }
}
/** Read-only preparation for a persistent exception covering the same whole unit. */
export async function prepareBatchWorkLimitIntent(
  ctx: HrContext,
  action: 'batch.unit.save' | 'batch.unit.submit',
  raw: Record<string, unknown>
) {
  await writer(ctx);
  const data = unitInput.parse({
      ...raw,
      idempotencyKey: 'work-limit-preview',
    }),
    b = await load(ctx, data.id);
  checkVersion(b, data.version);
  if (!/^u[1-9]\d{0,3}$/.test(data.unitId))
    throw new HrError('Time batch unit not found.', 404);
  const start = (Number(data.unitId.slice(1)) - 1) * limits.unitSize,
    rs = unitRows(
      await rows(ctx, b, { start, end: start + limits.unitSize }),
      data.unitId
    ),
    included = rs.filter((r) => !r.item.excluded);
  if (
    !included.length ||
    b.inputRevision !== data.unitRevision ||
    inputHash(b, rs) !== data.expectedInputHash ||
    b.previewCursor !== b.selectedCount
  )
    throw new HrError(changed, 409);
  const validation = await validateRows(ctx, b, rs);
  const plans = [];
  for (const r of included) {
    if (!r.allowed)
      throw new HrError('This batch item is no longer available.', 403);
    const error = (validation.get(r.item.id) ?? []).find(
      (i) => i.severity === 'error'
    );
    if (error) throw new HrError(error.message, 409);
    if (action === 'batch.unit.save') {
      if (r.item.targetTimesheetId)
        throw new HrError('This unit already has generated time.', 409);
      plans.push(
        await prepareTimeSave(
          ctx,
          {
            ...effective(b, r)!,
            personId: r.item.personId,
            siteId: b.siteId,
            date: b.date,
          },
          {
            targetId: r.item.plannedTimesheetId,
            scopeValidated: true,
            adoptionValidated: true,
          }
        )
      );
    } else {
      const error = targetIssues(r);
      if (error) throw new HrError(error.message, 409);
      plans.push(
        await prepareTimeSubmit(
          ctx,
          { id: r.target!.id, version: r.target!.version },
          { time: r.target!, scopeValidated: true, adoptionValidated: true }
        )
      );
    }
  }
  return {
    operation: cleanOperation({ action, data }),
    changes: plans.map((p) => p.limitChange),
    guards: (q: any): AtomicStep[] => [
      batchGuard(ctx, b),
      ...validation.rosterGuards,
      ...included.flatMap((r) => [
        rowGuard(ctx, b, r),
        guard(
          ctx,
          scopeCondition(ctx, sql`${r.item.personId}`, b.siteId, b.date)
        ),
      ]),
    ],
  };
}
export async function timeBatchCommand(
  ctx: HrContext,
  action: string,
  raw: unknown,
  sessionId?: string
) {
  ctx = withTimeBatchSession(ctx, sessionId);
  await writer(ctx);
  if (action === 'batch.create') return create(ctx, raw);
  if (action === 'batch.update') return update(ctx, raw);
  if (action === 'batch.preview') return preview(ctx, raw);
  if (['unit.save', 'unit.submit', 'unit.refresh'].includes(action))
    return executeUnit(ctx, action, raw);
  if (action === 'batch.cancel') {
    const data = identity
        .extend({ reason: z.string().trim().min(1).max(1000) })
        .strict()
        .parse(raw),
      prior = await previous(ctx, action, data);
    if (prior) return prior;
    const b = await load(ctx, data.id);
    checkVersion(b, data.version);
    return persist(
      ctx,
      action,
      data,
      { id: b.id, version: b.version + 1 },
      (q) => [
        batchGuard(ctx, b),
        q
          .update(batches)
          .set(updated(b, { status: 'cancelled', cancelReason: data.reason }))
          .where(eq(batches.id, b.id)),
      ]
    );
  }
  throw new HrError('Unknown time batch action.');
}
