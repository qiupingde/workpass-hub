import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAssignment, hrPerson, hrSite } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import type {
  TimeBatchDetail,
  TimeBatchIssue,
  TimeBatchItem,
  TimeBatchSummary,
  TimeBatchUnit,
} from '@/config/hr/time-batches';
import type { HrContext } from '@/config/hr/types';

import { HrError, permissionGuard } from '../core';
import {
  batches,
  current,
  date,
  effective,
  guard,
  id,
  inputHash,
  items,
  key,
  limits,
  load,
  manager,
  paging,
  rows,
  safeReceipt,
  scopeCondition,
  search,
  sessionGuard,
  unitId,
  unitUnwritten,
  withTimeBatchSession,
  writer,
  type Batch,
  type Row,
} from './shared';

export function unitDto(b: Batch, rs: Row[]): TimeBatchUnit {
  const included = rs.filter((r) => !r.item.excluded),
    saved = included.filter((r) => r.item.targetTimesheetId),
    submitted = included.filter((r) => r.item.stage === 'submitted'),
    issues: TimeBatchIssue[] = included.flatMap((r) =>
      !r.allowed
        ? [
            {
              code: 'unavailable',
              message: 'This batch item is no longer available.',
              severity: 'error',
              retryable: true,
            },
          ]
        : JSON.parse(r.item.issuesJson)
    ),
    errors = issues.filter((i) => i.severity === 'error').length,
    complete = b.previewCursor === b.selectedCount,
    live = b.status === 'active',
    allowed = included.every((r) => r.allowed),
    valid = included.every(
      (r) => r.item.validationRevision === b.inputRevision
    ),
    currentTargets = saved.every(
      (r) =>
        r.target &&
        r.target.version === r.item.targetTimesheetVersion &&
        r.target.status === 'draft'
    );
  return {
    id: unitId(rs[0].item.ordinal),
    revision: b.inputRevision,
    inputHash: inputHash(b, rs),
    itemCount: rs.length,
    includedCount: included.length,
    savedCount: saved.length,
    submittedCount: submitted.length,
    status: !included.length
      ? 'excluded'
      : submitted.length === included.length
        ? 'submitted'
        : saved.length === included.length
          ? 'saved'
          : saved.length
            ? 'mixed'
            : 'input',
    errorCount: errors,
    warningCount: issues.filter((i) => i.severity === 'warning').length,
    canSave:
      live &&
      complete &&
      valid &&
      allowed &&
      !errors &&
      included.length > 0 &&
      !saved.length,
    canSubmit:
      live &&
      complete &&
      allowed &&
      !errors &&
      included.length > 0 &&
      saved.length === included.length &&
      currentTargets,
    canRefresh: live && allowed && saved.length > 0,
  };
}
export async function detail(
  ctx: HrContext,
  b: Batch,
  all?: Row[]
): Promise<TimeBatchDetail> {
  const rs = all ?? (await rows(ctx, b, { summary: true })),
    included = rs.filter((r) => !r.item.excluded),
    saved = included.filter((r) => r.item.targetTimesheetId),
    submitted = included.filter((r) => r.item.stage === 'submitted'),
    units: TimeBatchUnit[] = [];
  for (let n = 0; n < rs.length; n += limits.unitSize)
    units.push(unitDto(b, rs.slice(n, n + limits.unitSize)));
  const [site]: { name: string }[] = await db()
    .select({ name: hrSite.name })
    .from(hrSite)
    .where(and(eq(hrSite.id, b.siteId), eq(hrSite.companyId, ctx.companyId)));
  return {
    id: b.id,
    version: b.version,
    inputRevision: b.inputRevision,
    siteId: b.siteId,
    siteName: site?.name ?? '',
    date: b.date,
    status:
      b.status === 'cancelled'
        ? 'cancelled'
        : included.length > 0 && submitted.length === included.length
          ? 'completed'
          : saved.length
            ? 'partial'
            : b.previewCursor === b.selectedCount
              ? 'ready'
              : 'draft',
    atomicity: 'unit',
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    selectionCapturedAt: b.createdAt,
    selectionHash: b.selectionHash,
    selectedCount: b.selectedCount,
    excludedCount: rs.length - included.length,
    savedCount: saved.length,
    submittedCount: submitted.length,
    unavailableCount: included.filter((r) => !r.allowed).length,
    errorCount: units.reduce((n, u) => n + u.errorCount, 0),
    warningCount: units.reduce((n, u) => n + u.warningCount, 0),
    previewComplete: b.previewCursor === b.selectedCount,
    previewProcessed: b.previewCursor,
    canEdit: b.status === 'active' && rs.some((r) => !r.unitFrozen),
    canPreview: b.status === 'active',
    canCancel: b.status === 'active',
    template: JSON.parse(b.templateJson),
    units,
  };
}
export function itemDto(b: Batch, r: Row): TimeBatchItem {
  const base = {
    itemId: r.item.id,
    ordinal: r.item.ordinal,
    unitId: unitId(r.item.ordinal),
    version: r.item.version,
    available: !!r.allowed,
    excluded: r.item.excluded,
    canEdit: b.status === 'active' && !!r.allowed && !r.unitFrozen,
    canExclude: b.status === 'active' && !r.unitFrozen,
  };
  if (!r.allowed) return { ...base, status: 'unavailable', issues: [] };
  return {
    ...base,
    personId: r.item.personId,
    personName: r.person?.name ?? '',
    personCode: r.person?.code ?? '',
    override: JSON.parse(r.item.overrideJson),
    effective: effective(b, r),
    status: r.item.excluded
      ? 'excluded'
      : (r.item.stage as 'input' | 'saved' | 'submitted'),
    issues: JSON.parse(r.item.issuesJson),
    target: r.target
      ? {
          id: r.target.id,
          version: r.target.version,
          status: r.target.status,
          canOpenRecord: true,
        }
      : null,
  };
}
export async function candidatePeople(
  ctx: HrContext,
  siteId: string,
  d: string,
  term: string
) {
  return db()
    .select({
      id: hrPerson.id,
      name: hrPerson.fullName,
      personCode: hrPerson.personnelCode,
      personnelStatus: hrPerson.status,
    })
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        scopeCondition(ctx, sql`${hrPerson.id}`, siteId, d),
        term
          ? sql`(instr(lower(${hrPerson.fullName}),${term.toLowerCase()})>0 or instr(lower(${hrPerson.personnelCode}),${term.toLowerCase()})>0)`
          : undefined
      )
    )
    .orderBy(hrPerson.id)
    .limit(limits.maxPeople + 1);
}
export async function getTimeBatches(
  ctx: HrContext,
  raw: Record<string, unknown>,
  sessionId?: string
) {
  ctx = withTimeBatchSession(ctx, sessionId);
  await writer(ctx);
  const view = String(raw.view ?? 'configuration'),
    p = paging.parse(raw),
    s = search.parse(raw.search);
  let out: unknown;
  const readGuards: AtomicStep[] = [];
  const checkPeople = (ids: string[], siteId: string, day: string) => {
    if (ids.length)
      readGuards.push(
        guard(
          ctx,
          sql`not exists(select 1 from json_each(${JSON.stringify(ids)}) checked where not (${scopeCondition(ctx, sql`checked.value`, siteId, day)}))`
        )
      );
  };
  const checkBatch = (b: Batch) =>
    readGuards.push(
      guard(
        ctx,
        sql`exists(select 1 from ${batches} where ${batches.id}=${b.id} and ${batches.companyId}=${ctx.companyId} and ${batches.version}=${b.version} and ${batches.createdBy}=${b.createdBy})`
      )
    );
  if (view === 'configuration')
    out = { canCreate: true, canManageCompany: manager(ctx), limits };
  else if (view === 'sites') {
    const d = date.parse(raw.date),
      where = and(
        eq(hrSite.companyId, ctx.companyId),
        raw.id ? eq(hrSite.id, id.parse(raw.id)) : undefined,
        s ? sql`instr(lower(${hrSite.name}),${s.toLowerCase()})>0` : undefined,
        sql`exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.siteId}=${hrSite.id} and ${hrAssignment.startOn}<=${d} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${d}) ${ctx.role === 'foreman' ? sql`and ${hrAssignment.foremanUserId}=${ctx.userId}` : sql``})`
      );
    const [count] = await db()
        .select({ n: sql<number>`count(*)` })
        .from(hrSite)
        .where(where),
      list = await db()
        .select({ id: hrSite.id, name: hrSite.name })
        .from(hrSite)
        .where(where)
        .orderBy(hrSite.name, hrSite.id)
        .limit(p.pageSize)
        .offset((p.page - 1) * p.pageSize);
    out = { ...p, total: Number(count.n), items: list };
    if (list.length)
      readGuards.push(
        guard(
          ctx,
          sql`not exists(select 1 from json_each(${JSON.stringify(list.map((x: any) => x.id))}) checked where not exists(select 1 from ${hrSite} site join ${hrAssignment} assignment on assignment.site_id=site.id and assignment.company_id=site.company_id where site.id=checked.value and site.company_id=${ctx.companyId} and assignment.start_on<=${d} and (assignment.end_on is null or assignment.end_on>=${d}) ${ctx.role === 'foreman' ? sql`and assignment.foreman_user_id=${ctx.userId}` : sql``}))`
        )
      );
  } else if (view === 'people') {
    const siteId = id.parse(raw.siteId),
      d = date.parse(raw.date),
      where = and(
        eq(hrPerson.companyId, ctx.companyId),
        scopeCondition(ctx, sql`${hrPerson.id}`, siteId, d),
        s
          ? sql`(instr(lower(${hrPerson.fullName}),${s.toLowerCase()})>0 or instr(lower(${hrPerson.personnelCode}),${s.toLowerCase()})>0)`
          : undefined
      ),
      [count] = await db()
        .select({ n: sql<number>`count(*)` })
        .from(hrPerson)
        .where(where),
      list = await db()
        .select({
          id: hrPerson.id,
          name: hrPerson.fullName,
          personCode: hrPerson.personnelCode,
          personnelStatus: hrPerson.status,
        })
        .from(hrPerson)
        .where(where)
        .orderBy(hrPerson.id)
        .limit(p.pageSize)
        .offset((p.page - 1) * p.pageSize);
    out = { ...p, total: Number(count.n), items: list };
    checkPeople(
      list.map((x: any) => x.id),
      siteId,
      d
    );
  } else if (view === 'batches') {
    if (
      raw.status !== undefined &&
      !['', 'active', 'cancelled'].includes(String(raw.status))
    )
      throw new HrError('Invalid batch status filter.');
    const where = and(
      eq(batches.companyId, ctx.companyId),
      manager(ctx) ? undefined : eq(batches.createdBy, ctx.userId),
      raw.status === 'cancelled'
        ? eq(batches.status, 'cancelled')
        : raw.status === 'active'
          ? eq(batches.status, 'active')
          : undefined
    );
    const [count] = await db()
        .select({ n: sql<number>`count(*)` })
        .from(batches)
        .where(where),
      list: Array<{ batch: Batch; siteName: string | null }> = await db()
        .select({ batch: batches, siteName: hrSite.name })
        .from(batches)
        .leftJoin(
          hrSite,
          and(
            eq(hrSite.id, batches.siteId),
            eq(hrSite.companyId, ctx.companyId)
          )
        )
        .where(where)
        .orderBy(desc(batches.createdAt), batches.id)
        .limit(p.pageSize)
        .offset((p.page - 1) * p.pageSize);
    const stats: Array<{
      id: string;
      excluded: number;
      saved: number;
      submitted: number;
      unavailable: number;
      errors: number;
      warnings: number;
      editable: number;
    }> = list.length
      ? await db()
          .select({
            id: items.batchId,
            excluded: sql<number>`sum(${items.excluded})`,
            saved: sql<number>`sum(case when ${items.excluded}=0 and ${items.targetTimesheetId} is not null then 1 else 0 end)`,
            submitted: sql<number>`sum(case when ${items.excluded}=0 and ${items.stage}='submitted' then 1 else 0 end)`,
            unavailable: sql<number>`sum(case when ${items.excluded}=0 and not (${scopeCondition(ctx, sql`${items.personId}`, sql`${batches.siteId}`, sql`${batches.date}`)}) then 1 else 0 end)`,
            errors: sql<number>`sum(case when ${items.excluded}=0 then case when not (${scopeCondition(ctx, sql`${items.personId}`, sql`${batches.siteId}`, sql`${batches.date}`)}) then 1 else (select count(*) from json_each(${items.issuesJson}) e where json_extract(e.value,'$.severity')='error') end else 0 end)`,
            warnings: sql<number>`sum(case when ${items.excluded}=0 and (${scopeCondition(ctx, sql`${items.personId}`, sql`${batches.siteId}`, sql`${batches.date}`)}) then (select count(*) from json_each(${items.issuesJson}) e where json_extract(e.value,'$.severity')='warning') else 0 end)`,
            editable: sql<number>`sum(case when ${unitUnwritten(ctx, sql`${batches.id}`, sql`${items.ordinal}`)} then 1 else 0 end)`,
          })
          .from(items)
          .innerJoin(
            batches,
            and(
              eq(batches.id, items.batchId),
              eq(batches.companyId, ctx.companyId)
            )
          )
          .where(
            and(
              eq(items.companyId, ctx.companyId),
              sql`${items.batchId} in (select value from json_each(${JSON.stringify(list.map((r) => r.batch.id))}))`
            )
          )
          .groupBy(items.batchId)
      : [];
    const summaries: TimeBatchSummary[] = list.map(({ batch: b, siteName }) => {
      const s = stats.find((s) => s.id === b.id) ?? {
          excluded: 0,
          saved: 0,
          submitted: 0,
          unavailable: 0,
          errors: 0,
          warnings: 0,
          editable: 0,
        },
        included = b.selectedCount - Number(s.excluded);
      return {
        id: b.id,
        version: b.version,
        inputRevision: b.inputRevision,
        siteId: b.siteId,
        siteName: siteName ?? '',
        date: b.date,
        status:
          b.status === 'cancelled'
            ? 'cancelled'
            : included > 0 && Number(s.submitted) === included
              ? 'completed'
              : Number(s.saved) > 0
                ? 'partial'
                : b.previewCursor === b.selectedCount
                  ? 'ready'
                  : 'draft',
        atomicity: 'unit',
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        selectionCapturedAt: b.createdAt,
        selectionHash: b.selectionHash,
        selectedCount: b.selectedCount,
        excludedCount: Number(s.excluded),
        savedCount: Number(s.saved),
        submittedCount: Number(s.submitted),
        unavailableCount: Number(s.unavailable),
        errorCount: Number(s.errors),
        warningCount: Number(s.warnings),
        previewComplete: b.previewCursor === b.selectedCount,
        previewProcessed: b.previewCursor,
        canEdit: b.status === 'active' && Number(s.editable) > 0,
        canPreview: b.status === 'active',
        canCancel: b.status === 'active',
      };
    });
    out = { ...p, total: Number(count.n), items: summaries };
  } else if (view === 'batch') {
    const b = await load(ctx, id.parse(raw.id));
    out = await detail(ctx, b);
    checkBatch(b);
  } else if (view === 'items') {
    const b = await load(ctx, id.parse(raw.id));
    let start = 0,
      total = b.selectedCount;
    if (raw.unitId) {
      if (!/^u[1-9]\d{0,3}$/.test(String(raw.unitId)))
        throw new HrError('Time batch unit not found.', 404);
      start = (Number(String(raw.unitId).slice(1)) - 1) * limits.unitSize;
      total = Math.max(0, Math.min(limits.unitSize, b.selectedCount - start));
    }
    const offset = (p.page - 1) * p.pageSize,
      list = await rows(ctx, b, {
        start: start + offset,
        end: start + Math.min(total, offset + p.pageSize),
      });
    out = { ...p, total, items: list.map((r) => itemDto(b, r)) };
    checkBatch(b);
    checkPeople(
      list.filter((r) => r.allowed).map((r) => r.item.personId),
      b.siteId,
      b.date
    );
  } else if (view === 'receipt') {
    const [r]: Array<typeof hrOperationReceipt.$inferSelect> = await db()
      .select()
      .from(hrOperationReceipt)
      .where(
        and(
          eq(hrOperationReceipt.companyId, ctx.companyId),
          eq(hrOperationReceipt.requestKey, key.parse(raw.requestKey)),
          eq(hrOperationReceipt.actorId, ctx.userId),
          sql`${hrOperationReceipt.action} like 'timeBatch.%'`
        )
      );
    if (!r) out = { found: false };
    else {
      const result = JSON.parse(r.resultJson),
        b = await load(ctx, result.id);
      readGuards.push(await safeReceipt(ctx, b, result));
      out = {
        found: true,
        action: r.action.slice('timeBatch.'.length),
        result,
      };
    }
  } else throw new HrError('Unknown time batch view.');
  await current(ctx);
  await atomic(() => [permissionGuard(ctx), sessionGuard(ctx), ...readGuards]);
  return out;
}
