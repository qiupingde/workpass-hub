import { and, asc, desc, eq, like, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrAssignment, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrScheduleAssignment as assignments,
  hrScheduleShift as shifts,
  hrScheduleSnapshot as snapshots,
} from '@/config/db/hr-scheduling-schema';
import type {
  ScheduleAssignment,
  ScheduleCalendarDay,
  ScheduleConfiguration,
  ScheduleMonth,
  ScheduleMonthDay,
  SchedulePage,
  SchedulePerson,
  ScheduleShiftVersion,
  ScheduleSnapshot,
} from '@/config/hr/scheduling';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { calendarConfig } from '../leave-management/configuration';
import {
  cellKey,
  controlDto,
  loadRoster,
  resolveCell,
  sourceDto,
} from '../roster/data';
import {
  planningOriginItemCondition,
  planningSavedSourceCondition,
} from '../roster/planning-scope-sql';
import { protections } from '../roster/protection';
import { readablePlanningCandidateGroups } from '../roster/read-access';
import { hash } from '../roster/shared';
import {
  personalScheduleCalendarDays,
  scheduleCalendarForReader,
} from './calendar-projection';
import {
  addDay,
  canManage,
  current,
  dayScope,
  identifier,
  monthBounds,
  paging,
  rangeScope,
  reader,
  shiftDto,
} from './shared';

export const calendarDays = (
  dates: string[],
  calendar: Awaited<ReturnType<typeof calendarConfig>>
): ScheduleCalendarDay[] =>
  dates.map((date) => ({
    date,
    holiday:
      calendar.definition.holidays.includes(date) &&
      !calendar.definition.workingDates.includes(date),
    holidayName: null,
    workingOverride: calendar.definition.workingDates.includes(date),
  }));
export async function configuration(
  ctx: HrContext
): Promise<ScheduleConfiguration> {
  await current(ctx);
  const calendar = await calendarConfig(ctx);
  return {
    canManage: canManage(ctx),
    canReadTeam: canManage(ctx) || ctx.role === 'foreman',
    personId: ctx.personId ?? null,
    timezone: calendar.definition.timezone,
    calendar: {
      source: 'leave_calendar',
      version: calendar.version,
      configured: calendar.version > 0,
    },
    limits: {
      maxBreaks: 8,
      maxObservedIntervals: 16,
      maxAssignmentDays: 366,
      maxPageSize: 50,
    },
  };
}
function peopleScope(ctx: HrContext, start: string, end: string) {
  return canManage(ctx)
    ? sql`1`
    : or(
        ctx.personId && ctx.permissions.includes('self.read')
          ? eq(hrPerson.id, ctx.personId)
          : sql`0`,
        ctx.role === 'foreman'
          ? sql`exists(select 1 from ${hrAssignment} where ${hrAssignment.companyId}=${ctx.companyId} and ${hrAssignment.personId}=${hrPerson.id} and ${hrAssignment.foremanUserId}=${ctx.userId} and ${hrAssignment.startOn}<=${end} and (${hrAssignment.endOn} is null or ${hrAssignment.endOn}>=${start}))`
          : sql`0`
      )!;
}
export async function monthPerson(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  await reader(ctx);
  const bounds = monthBounds(raw.month),
    id = identifier.parse(raw.personId ?? ctx.personId ?? '');
  const [p] = await db()
    .select()
    .from(hrPerson)
    .where(
      and(
        eq(hrPerson.companyId, ctx.companyId),
        eq(hrPerson.id, id),
        peopleScope(ctx, bounds.start, bounds.end)
      )
    );
  if (!p) throw new HrError('Record not found in this company', 404);
  return { p: p as typeof hrPerson.$inferSelect, ...bounds };
}
export async function people(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<SchedulePage<SchedulePerson>> {
  await reader(ctx);
  const page = paging.parse(raw),
    bounds = monthBounds(raw.month);
  const condition = and(
    eq(hrPerson.companyId, ctx.companyId),
    peopleScope(ctx, bounds.start, bounds.end),
    page.search
      ? or(
          like(hrPerson.fullName, `%${page.search}%`),
          like(hrPerson.personnelCode, `%${page.search}%`)
        )
      : undefined
  )!;
  const [items, [count]] = await Promise.all([
    db()
      .select({
        id: hrPerson.id,
        name: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
      })
      .from(hrPerson)
      .where(condition)
      .orderBy(asc(hrPerson.fullName), asc(hrPerson.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(hrPerson)
      .where(condition),
  ]);
  await current(ctx);
  return {
    items,
    total: Number(count.total),
    page: page.page,
    pageSize: page.pageSize,
  };
}
export async function shiftList(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<SchedulePage<ScheduleShiftVersion>> {
  await reader(ctx);
  const page = paging.parse(raw),
    status = raw.status
      ? z.enum(['draft', 'published']).parse(raw.status)
      : undefined;
  const condition = and(
    eq(shifts.companyId, ctx.companyId),
    canManage(ctx) ? undefined : eq(shifts.status, 'published'),
    status ? eq(shifts.status, status) : undefined,
    page.id ? eq(shifts.id, page.id) : undefined
  )!;
  const [rows, [count]] = await Promise.all([
    db()
      .select()
      .from(shifts)
      .where(condition)
      .orderBy(asc(shifts.code), desc(shifts.revision))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(shifts)
      .where(condition),
  ]);
  await current(ctx);
  return {
    items: rows.map(shiftDto),
    total: Number(count.total),
    page: page.page,
    pageSize: page.pageSize,
  };
}
export async function assignmentList(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<SchedulePage<ScheduleAssignment>> {
  const { p, start, end } = await monthPerson(ctx, raw),
    page = paging.parse(raw),
    status = z
      .enum(['active', 'replaced', 'cancelled'])
      .parse(raw.status ?? 'active');
  const condition = and(
    eq(assignments.companyId, ctx.companyId),
    eq(assignments.personId, p.id),
    eq(assignments.status, status),
    sql`${assignments.startOn}<=${end} and ${assignments.endOn}>=${start}`,
    rangeScope(
      ctx,
      sql`${assignments.personId}`,
      sql`${assignments.startOn}`,
      sql`${assignments.endOn}`
    ),
    planningOriginItemCondition(
      ctx,
      sql`${assignments.personId}`,
      sql`${assignments.originPlanItemId}`
    ),
    page.id ? eq(assignments.id, page.id) : undefined
  )!;
  const [rows, [count]] = await Promise.all([
    db()
      .select({ row: assignments, shift: shifts })
      .from(assignments)
      .innerJoin(
        shifts,
        and(
          eq(shifts.id, assignments.shiftId),
          eq(shifts.companyId, ctx.companyId)
        )
      )
      .where(condition)
      .orderBy(desc(assignments.startOn), desc(assignments.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(assignments)
      .where(condition),
  ]);
  await current(ctx);
  return {
    items: rows.map(({ row: r, shift }: any) => ({
      id: r.id,
      personId: p.id,
      personName: p.fullName,
      shiftId: shift.id,
      shiftName: JSON.parse(shift.definitionJson).name,
      shiftRevision: shift.revision,
      startOn: r.startOn,
      endOn: r.endOn,
      version: r.version,
      status: r.status,
      replacesId: r.replacesId,
      reason: canManage(ctx) ? r.reason : '',
      canReplace:
        canManage(ctx) && r.status === 'active' && !r.originPlanItemId,
      canCancel: canManage(ctx) && r.status === 'active' && !r.originPlanItemId,
    })),
    total: Number(count.total),
    page: page.page,
    pageSize: page.pageSize,
  };
}
export async function month(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<ScheduleMonth> {
  const { p, start, end, month: monthId } = await monthPerson(ctx, raw),
    calendar = await calendarConfig(ctx);
  const [arrangements, saved, scopeAssignments] = await Promise.all([
    loadRoster(ctx, [p.id], start, end),
    db()
      .select({
        id: snapshots.id,
        businessDate: snapshots.businessDate,
        assignmentId: snapshots.assignmentId,
      })
      .from(snapshots)
      .where(
        and(
          eq(snapshots.companyId, ctx.companyId),
          eq(snapshots.personId, p.id),
          sql`${snapshots.businessDate}>=${start} and ${snapshots.businessDate}<=${end}`,
          rangeScope(
            ctx,
            sql`${snapshots.personId}`,
            sql`${snapshots.businessDate}`,
            sql`${snapshots.lastDate}`
          ),
          planningSavedSourceCondition(
            ctx,
            sql`${snapshots.personId}`,
            sql`${snapshots.businessDate}`,
            sql`json_extract(${snapshots.previewJson},'$.source.scheduleSource')`
          )
        )
      )
      .orderBy(desc(snapshots.createdAt), desc(snapshots.id)),
    ctx.role === 'foreman'
      ? db()
          .select()
          .from(hrAssignment)
          .where(
            and(
              eq(hrAssignment.companyId, ctx.companyId),
              eq(hrAssignment.personId, p.id),
              eq(hrAssignment.foremanUserId, ctx.userId)
            )
          )
      : [],
  ]);
  const authorized = (d: string) =>
    canManage(ctx) ||
    ctx.personId === p.id ||
    scopeAssignments.some(
      (a: any) => a.startOn <= d && (!a.endOn || a.endOn >= d)
    );
  const days: ScheduleMonthDay[] = [];
  const cells = [...arrangements.cells.values()];
  const planningAllowed = await readablePlanningCandidateGroups(
    ctx,
    cells.map((cell) => cell.candidates)
  );
  const planningAllowedByDate = new Map(
    cells.map((cell, index) => [cell.businessDate, planningAllowed[index]])
  );
  const protectedDates = await protections(
    ctx,
    [...arrangements.cells.values()].flatMap((c) => [
      { personId: p.id, businessDate: c.businessDate },
      ...(resolveCell(c).highest.some((v) => (v.rule?.endMinute ?? 0) > 1440)
        ? [{ personId: p.id, businessDate: addDay(c.businessDate) }]
        : []),
    ])
  );
  const readableDates = cells
    .filter((cell) => {
      const d = cell.businessDate;
      return (
        authorized(d) &&
        planningAllowedByDate.get(d) === true &&
        (!resolveCell(cell).highest.some(
          (v) => (v.rule?.endMinute ?? 0) > 1440
        ) ||
          authorized(addDay(d)))
      );
    })
    .map((cell) => cell.businessDate);
  const personalCalendar = readableDates.length
    ? await loadPersonalCalendar(ctx, p.id, readableDates, calendar)
    : null;
  const personalDays = new Map(
    scheduleCalendarForReader(
      ctx,
      p.id,
      personalScheduleCalendarDays(personalCalendar?.days ?? [])
    ).map((d) => [d.date, d])
  );
  for (let d = start; d <= end; d = addDay(d)) {
    const cell = arrangements.cells.get(cellKey(p.id, d))!,
      resolution = resolveCell(cell),
      chosen = resolution.selected,
      def = chosen?.shift ? JSON.parse(chosen.shift.definitionJson) : null,
      rule = chosen?.rule ?? null;
    const allowed =
      authorized(d) &&
      planningAllowedByDate.get(d) === true &&
      (!resolution.highest.some((v) => (v.rule?.endMinute ?? 0) > 1440) ||
        authorized(addDay(d)));
    days.push({
      businessDate: d,
      status: !allowed ? 'outside_scope' : resolution.status,
      assignmentId: allowed ? (chosen?.row?.id ?? null) : null,
      assignmentVersion: allowed ? (chosen?.row?.version ?? null) : null,
      shiftId: allowed ? (chosen?.shift?.id ?? null) : null,
      shiftName: allowed ? (def?.name ?? null) : null,
      shiftRevision: allowed ? (chosen?.shift?.revision ?? null) : null,
      rule: allowed ? rule : null,
      calendar: allowed
        ? (personalDays.get(d) ?? calendarDays([d], calendar)[0])
        : calendarDays([d], calendar)[0],
      snapshotId: allowed
        ? (saved.find((s: any) => s.businessDate === d)?.id ?? null)
        : null,
      scheduleSource: allowed
        ? sourceDto(cell)
        : {
            resolverVersion: 'c2-1',
            businessDate: d,
            status: 'outside_scope',
            unassignedReason: null,
            selected: null,
            highestCandidateCount: 0,
            shadowedCandidateCount: 0,
            semanticFingerprint: null,
            effectiveRule: null,
          },
      dayControl: allowed
        ? controlDto(ctx, cell, [
            ...new Set(
              [
                ...(protectedDates.get(cellKey(p.id, d)) ?? []),
                ...(rule?.endMinute && rule.endMinute > 1440
                  ? (protectedDates.get(cellKey(p.id, addDay(d))) ?? [])
                  : []),
              ].map((i) => i.code)
            ),
          ])
        : undefined,
    });
  }
  await current(ctx);
  if (ctx.role === 'foreman') {
    const fresh = await db()
      .select()
      .from(hrAssignment)
      .where(
        and(
          eq(hrAssignment.companyId, ctx.companyId),
          eq(hrAssignment.personId, p.id),
          eq(hrAssignment.foremanUserId, ctx.userId)
        )
      );
    if (hash(fresh) !== hash(scopeAssignments))
      throw new HrError('Schedule changed. Refresh and try again.', 409);
  }
  return {
    month: monthId,
    personId: p.id,
    personName: p.fullName,
    timezone: calendar.definition.timezone,
    calendarVersion: calendar.version,
    days,
  };
}
export async function snapshotList(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<SchedulePage<ScheduleSnapshot>> {
  await reader(ctx);
  const page = paging.parse(raw);
  let p: typeof hrPerson.$inferSelect, start: string, end: string;
  if (page.id) {
    const [record] = await db()
      .select({ saved: snapshots, person: hrPerson })
      .from(snapshots)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, snapshots.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(
        and(
          eq(snapshots.companyId, ctx.companyId),
          eq(snapshots.id, page.id),
          raw.personId
            ? eq(snapshots.personId, identifier.parse(raw.personId))
            : undefined,
          rangeScope(
            ctx,
            sql`${snapshots.personId}`,
            sql`${snapshots.businessDate}`,
            sql`${snapshots.lastDate}`
          ),
          planningSavedSourceCondition(
            ctx,
            sql`${snapshots.personId}`,
            sql`${snapshots.businessDate}`,
            sql`json_extract(${snapshots.previewJson},'$.source.scheduleSource')`
          )
        )
      );
    if (!record) throw new HrError('Record not found in this company', 404);
    p = record.person;
    start = record.saved.businessDate;
    end = record.saved.lastDate;
  } else ({ p, start, end } = await monthPerson(ctx, raw));
  const condition = and(
    eq(snapshots.companyId, ctx.companyId),
    eq(snapshots.personId, p.id),
    page.id
      ? eq(snapshots.id, page.id)
      : sql`${snapshots.businessDate}>=${start} and ${snapshots.businessDate}<=${end}`,
    rangeScope(
      ctx,
      sql`${snapshots.personId}`,
      sql`${snapshots.businessDate}`,
      sql`${snapshots.lastDate}`
    ),
    planningSavedSourceCondition(
      ctx,
      sql`${snapshots.personId}`,
      sql`${snapshots.businessDate}`,
      sql`json_extract(${snapshots.previewJson},'$.source.scheduleSource')`
    )
  )!;
  const [rows, [count]] = await Promise.all([
    db()
      .select()
      .from(snapshots)
      .where(condition)
      .orderBy(desc(snapshots.createdAt), desc(snapshots.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ total: sql<number>`count(*)` })
      .from(snapshots)
      .where(condition),
  ]);
  await current(ctx);
  const stillAllowed = rows.length
    ? await db()
        .select({ id: snapshots.id })
        .from(snapshots)
        .where(
          and(
            condition,
            sql`${snapshots.id} in(select value from json_each(${JSON.stringify(rows.map((r: any) => r.id))}))`
          )
        )
    : [];
  if (stillAllowed.length !== rows.length)
    throw new HrError('Record not found in this company', 404);
  return {
    items: rows.map((r: any) => {
      const saved = JSON.parse(r.previewJson);
      return {
        id: r.id,
        personId: r.personId,
        personName: p.fullName,
        businessDate: r.businessDate,
        createdAt: r.createdAt,
        status: 'preview',
        preview: {
          ...saved,
          calendar: scheduleCalendarForReader(ctx, r.personId, saved.calendar),
          source: {
            ...saved.source,
            ...(saved.source?.dayControl
              ? {
                  dayControl: {
                    ...saved.source.dayControl,
                    reason: canManage(ctx)
                      ? saved.source.dayControl.reason
                      : null,
                    canLock: false,
                    canUnlock: false,
                  },
                }
              : {}),
          },
          canSaveSnapshot: false,
        },
      };
    }),
    total: Number(count.total),
    page: page.page,
    pageSize: page.pageSize,
  };
}
