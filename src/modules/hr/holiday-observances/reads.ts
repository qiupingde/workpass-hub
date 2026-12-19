import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import {
  hrPersonalHolidayObservance as records,
  hrHolidayOccurrence as roots,
} from '@/config/db/hr-holiday-observance-schema';
import { user } from '@/config/db/schema';
import type {
  HolidayObservanceDetail,
  HolidayObservanceSummary,
  HolidayOccurrenceReference,
  PersonalCalendarDay,
} from '@/config/hr/holiday-observances';
import type { HrContext } from '@/config/hr/types';

import { calendarConfig } from '../leave-management/configuration';
import { readBatch } from '../read-batch';
import { loadPersonalCalendar } from './calendar';
import { componentOptions } from './calendar-update';
import { projectImpacts } from './impacts';
import {
  occurrenceReference,
  prepareObservance,
  record,
  type ObservanceRow,
} from './preview';
import {
  canManage,
  CHANGED,
  current,
  dateRange,
  HrError,
  id,
  manager,
  paging,
  readPerson,
  version,
} from './shared';

const nameSql = sql<string>`coalesce((select p.full_name from hr_person p where p.id=${records.personId} and p.company_id=${records.companyId}),'')`;
function frozenOccurrence(row: ObservanceRow): HolidayOccurrenceReference {
  const saved = JSON.parse(row.componentRuleSnapshotJson);
  const occurrence = saved.occurrence as HolidayOccurrenceReference | undefined;
  return occurrence
    ? { ...occurrence, canSelect: false }
    : {
        id: row.occurrenceId,
        version: row.occurrenceVersion,
        originalOn: row.originalOn,
        status: 'active',
        calendarVersion: row.calendarVersion,
        canSelect: false,
        unavailableCodes: [],
      };
}
function summary(
  row: ObservanceRow,
  personName: string
): HolidayObservanceSummary {
  return {
    id: row.id,
    version: row.version,
    personId: row.personId,
    personName,
    status: row.status as HolidayObservanceSummary['status'],
    occurrence: frozenOccurrence(row),
    observedOn: row.observedOn,
    confirmedAt: row.confirmedAt,
    cancelledAt: row.cancelledAt,
    sourceCurrent: null,
    canOpenRecord: true,
  };
}
export async function configuration(ctx: HrContext) {
  await current(ctx);
  const calendar = await calendarConfig(ctx),
    key = calendar.definition.observanceComponentKey ?? null;
  const componentList = canManage(ctx) ? await componentOptions(ctx, key) : [];
  await current(ctx);
  return {
    companyId: ctx.companyId,
    personId: ctx.personId ?? null,
    timezone: calendar.definition.timezone,
    canManage: canManage(ctx),
    canReadOwn: !!ctx.personId && ctx.permissions.includes('self.read'),
    componentRule: { key, configured: !!key },
    componentOptions: componentList,
    limits: { maxPageSize: 50, maxRangeDays: 31, maxAffectedDates: 4 },
  };
}
export async function people(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const page = paging.parse(raw),
    term = z.string().trim().max(100).default('').parse(raw.search);
  const where = and(
    eq(hrPerson.companyId, ctx.companyId),
    raw.id ? eq(hrPerson.id, id.parse(raw.id)) : undefined,
    term ? sql`instr(lower(${hrPerson.fullName}),lower(${term}))>0` : undefined
  );
  const [rows, [count]] = await readBatch<
    [Array<{ id: string; name: string }>, Array<{ n: number }>]
  >([
    db()
      .select({ id: hrPerson.id, name: hrPerson.fullName })
      .from(hrPerson)
      .where(where)
      .orderBy(hrPerson.fullName, hrPerson.id)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPerson)
      .where(where),
  ]);
  await current(ctx);
  return { items: rows, total: Number(count.n), ...page };
}
export async function occurrences(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  await current(ctx);
  if (
    !canManage(ctx) &&
    (!ctx.personId || !ctx.permissions.includes('self.read'))
  )
    throw new HrError('Personal holiday access denied.', 403);
  const page = paging.parse(raw),
    dates = dateRange(raw.from, raw.to),
    includeRetired =
      raw.includeRetired === true || raw.includeRetired === 'true';
  const where = and(
    eq(roots.companyId, ctx.companyId),
    sql`${roots.originalOn}>=${dates[0]} and ${roots.originalOn}<=${dates.at(-1)!}`,
    includeRetired && canManage(ctx) ? undefined : eq(roots.status, 'active')
  );
  const [rows, [count]] = await readBatch<
    [Array<typeof roots.$inferSelect>, Array<{ n: number }>]
  >([
    db()
      .select()
      .from(roots)
      .where(where)
      .orderBy(roots.originalOn, roots.id)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(roots)
      .where(where),
  ]);
  await current(ctx);
  return {
    items: rows.map((r) => occurrenceReference(r, canManage(ctx))),
    total: Number(count.n),
    ...page,
  };
}
export async function observances(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  await current(ctx);
  const scope = z.enum(['mine', 'manage']).default('mine').parse(raw.scope),
    page = paging.parse(raw),
    dates = dateRange(raw.from, raw.to);
  if (scope === 'manage') await manager(ctx);
  if (
    scope === 'mine' &&
    (!ctx.personId || !ctx.permissions.includes('self.read'))
  )
    throw new HrError('Personal holiday record not found.', 404);
  const personId =
    scope === 'mine'
      ? ctx.personId!
      : raw.personId
        ? id.parse(raw.personId)
        : null;
  if (scope === 'mine' && raw.personId && raw.personId !== ctx.personId)
    throw new HrError('Personal holiday record not found.', 404);
  const status = raw.status
    ? z
        .enum(['draft', 'confirmed', 'superseded', 'cancelled'])
        .parse(raw.status)
    : undefined;
  const where = and(
    eq(records.companyId, ctx.companyId),
    personId ? eq(records.personId, personId) : undefined,
    scope === 'mine' || !canManage(ctx)
      ? sql`${records.confirmedAt} is not null`
      : undefined,
    status ? eq(records.status, status) : undefined,
    sql`(${records.originalOn} between ${dates[0]} and ${dates.at(-1)!} or ${records.observedOn} between ${dates[0]} and ${dates.at(-1)!})`
  );
  const [rows, [count]] = await readBatch<
    [Array<ObservanceRow & { personName: string }>, Array<{ n: number }>]
  >([
    db()
      .select({ ...getTableColumns(records), personName: nameSql })
      .from(records)
      .where(where)
      .orderBy(desc(records.createdAt), records.id)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(records)
      .where(where),
  ]);
  await current(ctx);
  return {
    items: rows.map((r) => summary(r, r.personName)),
    total: Number(count.n),
    ...page,
  };
}
export async function observance(
  ctx: HrContext,
  value: unknown
): Promise<HolidayObservanceDetail> {
  await current(ctx);
  const row = await record(ctx, value);
  readPerson(ctx, row.personId);
  if (!canManage(ctx) && row.confirmedAt === null)
    throw new HrError('Personal holiday record not found.', 404);
  const [person] = await db()
    .select({ name: hrPerson.fullName })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, row.personId))
    );
  const [occurrence] = await db()
    .select()
    .from(roots)
    .where(
      and(eq(roots.companyId, ctx.companyId), eq(roots.id, row.occurrenceId))
    );
  const calendar = await calendarConfig(ctx),
    management = canManage(ctx);
  let sourceCurrent =
    row.status === 'confirmed' &&
    occurrence?.status === 'active' &&
    calendar.definition.holidays.includes(row.originalOn) &&
    (calendar.definition.observanceComponentKey ?? null) === row.componentKey;
  let blockerCodes: string[] = [],
    canConfirm = false;
  if (management && row.status === 'draft') {
    try {
      const p = await prepareObservance(
        ctx,
        {
          personId: row.personId,
          occurrenceId: row.occurrenceId,
          observedOn: row.observedOn,
          ...(row.replacesId
            ? {
                replacesId: row.replacesId,
                replacesVersion: row.replacesVersion,
              }
            : {}),
        },
        undefined,
        { includeRecords: false }
      );
      sourceCurrent =
        p.occurrence.version === row.occurrenceVersion &&
        p.personal.calendar.version === row.calendarVersion;
      blockerCodes = p.result.blockerCodes;
      canConfirm = p.result.canConfirm;
    } catch (error) {
      if (!(error instanceof HrError) || error.status !== 409) throw error;
      blockerCodes = ['holiday_source_changed'];
      sourceCurrent = false;
    }
  }
  const names = management
    ? ((await db()
        .select({ userId: user.id, name: user.name })
        .from(user)
        .where(
          sql`${user.id} in (select value from json_each(${JSON.stringify([row.confirmedBy, row.cancelledBy].filter(Boolean))}))`
        )) as Array<{ userId: string; name: string }>)
    : [];
  await current(ctx);
  return {
    ...summary(row, person?.name ?? ''),
    sourceCurrent,
    calendarVersion: row.calendarVersion,
    employeeNote: row.employeeNote,
    managementReason: management ? row.managementReason : null,
    applicabilityBasis: management ? row.applicabilityBasis : null,
    confirmedBy: management
      ? (names.find((n) => n.userId === row.confirmedBy) ?? null)
      : null,
    cancelledBy: management
      ? (names.find((n) => n.userId === row.cancelledBy) ?? null)
      : null,
    cancellationReason: management ? row.cancellationReason : null,
    component: {
      configured: !!row.componentKey,
      key: row.componentKey,
      relation: row.componentKey
        ? 'exclusive_same_component'
        : 'not_configured',
    },
    replacesId: row.replacesId,
    replacesVersion: row.replacesVersion,
    replacedById: row.replacedById,
    canEdit: management && row.status === 'draft',
    canPreview: management && ['draft', 'confirmed'].includes(row.status),
    canConfirm: management && row.status === 'draft' && canConfirm,
    canCancel: management && ['draft', 'confirmed'].includes(row.status),
    canReplace: management && row.status === 'confirmed',
    blockerCodes,
  };
}
export async function days(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<PersonalCalendarDay[]> {
  await current(ctx);
  const personId = raw.personId ? id.parse(raw.personId) : ctx.personId;
  if (!personId) throw new HrError('Personal holiday record not found.', 404);
  readPerson(ctx, personId);
  const [person] = await db()
    .select({ id: hrPerson.id })
    .from(hrPerson)
    .where(
      and(eq(hrPerson.companyId, ctx.companyId), eq(hrPerson.id, personId))
    );
  if (!person) throw new HrError('Personal holiday record not found.', 404);
  const result = await loadPersonalCalendar(
    ctx,
    personId,
    dateRange(raw.from, raw.to)
  );
  await current(ctx);
  return result.days.map((day) => ({
    ...day,
    sources: day.sources.map((source) => ({
      ...source,
      canOpenRecord:
        source.kind === 'personal_observance' && !!source.observanceId,
    })),
  }));
}
export async function impacts(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const mode = z.enum(['confirm', 'cancel']).parse(raw.mode),
    page = paging.parse(raw),
    fingerprint = z.string().length(64).parse(raw.sourceFingerprint);
  const old = mode === 'cancel' ? await record(ctx, raw.id) : undefined;
  if (old && old.version !== version.parse(Number(raw.version)))
    throw new HrError(CHANGED, 409);
  const p = await prepareObservance(
    ctx,
    mode === 'confirm'
      ? {
          personId: raw.personId,
          occurrenceId: raw.occurrenceId,
          observedOn: raw.observedOn,
          ...(raw.replacesId
            ? {
                replacesId: raw.replacesId,
                replacesVersion: Number(raw.replacesVersion),
              }
            : {}),
        }
      : {},
    old,
    { includeRecords: false }
  );
  if (p.result.sourceFingerprint !== fingerprint)
    throw new HrError(CHANGED, 409);
  const type = raw.recordType
    ? z
        .enum([
          'leave',
          'timesheet',
          'quantity_statement',
          'entitlement_lot',
          'payroll',
        ])
        .parse(raw.recordType)
    : null;
  const result = await p.impact.page(page, type);
  await current(ctx);
  return { ...result, sourceFingerprint: p.result.sourceFingerprint };
}
