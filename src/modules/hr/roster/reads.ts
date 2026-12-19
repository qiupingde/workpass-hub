import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrAttendanceCalculation } from '@/config/db/hr-attendance-schema';
import { hrPerson, hrSite } from '@/config/db/hr-core-schema';
import {
  hrScheduleAssignment,
  hrScheduleShift,
  hrScheduleSnapshot,
} from '@/config/db/hr-scheduling-schema';
import type {
  RosterCounts,
  RosterDay,
  RosterHistoryEntry,
  RosterPlan,
  RosterPlanItem,
  RosterPlanSummary,
  RosterSourceDetail,
  RosterSourceKind,
} from '@/config/hr/roster';
import type { HrContext } from '@/config/hr/types';
import { readTeamTranslations } from '@/lib/hr-team-translations';

import { calculationHistoryCondition } from '../attendance/calculation-history';
import { HrError } from '../core';
import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { calendarConfig } from '../leave-management/configuration';
import {
  personalScheduleCalendarDays,
  scheduleCalendarForReader,
} from '../scheduling/calendar-projection';
import { person } from '../scheduling/shared';
import {
  cellKey,
  controlDto,
  dayRule,
  itemTarget,
  loadRoster,
  resolveCell,
  selectedDto,
  sourceDto,
  type Candidate,
} from './data';
import { candidateDtos, eligibility } from './eligibility';
import { planningSavedSourceCondition } from './planning-scope-sql';
import type { ItemPreview } from './preview';
import { protections } from './protection';
import { requirePlanningCandidateScope } from './read-access';
import {
  addDay,
  canManage,
  checkRange,
  current,
  date,
  id,
  items,
  limits,
  load,
  manager,
  members,
  paging,
  planItems,
  plans,
  rangeScope,
  reader,
  search,
  sourceKind,
  teams,
  type Item,
  type Plan,
} from './shared';

export async function configuration(ctx: HrContext) {
  await reader(ctx);
  const calendar = await calendarConfig(ctx);
  return {
    canManage: canManage(ctx),
    canReadTeam: canManage(ctx) || ctx.role === 'foreman',
    personId: ctx.personId ?? null,
    timezone: calendar.definition.timezone,
    priorityOrder: ['day_override', 'person', 'team', 'site'],
    limits,
  };
}
const previewValue = (p: Plan, i: Item): ItemPreview | null =>
  i.validationRevision === p.inputRevision && i.previewJson !== 'null'
    ? JSON.parse(i.previewJson)
    : null;
export function counts(p: Plan, rows: Item[]): RosterCounts {
  return {
    people: new Set(rows.map((i) => i.personId)).size,
    personDays: rows.length,
    included: rows.filter((i) => !i.excluded).length,
    excluded: rows.filter((i) => i.excluded).length,
    changed: rows.filter((i) => !i.excluded && previewValue(p, i)?.changed)
      .length,
    selectedChanged: rows.filter(
      (i) => !i.excluded && previewValue(p, i)?.selectedChanged
    ).length,
    errors: rows.filter(
      (i) =>
        !i.excluded &&
        previewValue(p, i)?.issues.some((v) => v.severity === 'error')
    ).length,
    warnings: rows.filter(
      (i) =>
        !i.excluded &&
        previewValue(p, i)?.issues.some((v) => v.severity === 'warning')
    ).length,
    active: rows.filter((i) => i.lifecycle === 'active').length,
    replaced: rows.filter((i) => i.lifecycle === 'replaced').length,
    withdrawn: rows.filter((i) => i.lifecycle === 'withdrawn').length,
  };
}
function summary(p: Plan, c: RosterCounts): RosterPlanSummary {
  const complete = p.previewCursor === p.itemCount && !!p.manifestHash,
    ready =
      p.status === 'draft' &&
      complete &&
      c.included > 0 &&
      c.changed > 0 &&
      c.errors === 0;
  return {
    id: p.id,
    key: p.key,
    revision: p.revision,
    version: p.version,
    kind: p.kind as RosterPlanSummary['kind'],
    name: p.name,
    status: p.status as RosterPlanSummary['status'],
    sourceKind: p.sourceKind as RosterSourceKind,
    sourceId: p.sourceId,
    sourceLabel: p.sourceLabel,
    sourceLabelTranslations: readTeamTranslations(
      p.sourceLabelTranslationsJson
    ),
    startOn: p.startOn,
    endOn: p.endOn,
    capturedAt: p.capturedAt,
    selectionHash: p.selectionHash,
    counts: c,
    previewProcessed: p.previewCursor,
    previewComplete: complete,
    ready,
    manifestHash: p.manifestHash,
    publishedAt: p.publishedAt,
    canEdit: p.status === 'draft',
    canPreview: p.status === 'draft',
    canPublish: ready,
    canCancel: p.status === 'draft',
    canWithdraw: p.status === 'published' && c.active > 0,
  };
}
export async function planDetail(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<RosterPlan> {
  const p = await load(ctx, id.parse(raw.id)),
    rows = await planItems(ctx, p);
  await current(ctx);
  return {
    ...summary(p, counts(p, rows)),
    template: JSON.parse(p.templateJson),
    reason: p.reason,
    exclusions: JSON.parse(p.exclusionsJson),
    copy: JSON.parse(p.copyJson),
    sourcePlanId: p.sourcePlanId,
  };
}
export async function planList(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const page = paging.parse(raw),
    term = search.parse(raw.search),
    status = raw.status
      ? z.enum(['draft', 'published', 'cancelled']).parse(raw.status)
      : undefined,
    where = and(
      eq(plans.companyId, ctx.companyId),
      status ? eq(plans.status, status) : undefined,
      term ? sql`instr(lower(${plans.name}),lower(${term}))>0` : undefined
    )!;
  const [rows, [total]]: [Plan[], Array<{ n: number }>] = await Promise.all([
    db()
      .select()
      .from(plans)
      .where(where)
      .orderBy(desc(plans.createdAt), desc(plans.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(plans)
      .where(where),
  ]);
  const summaries: Array<RosterCounts & { planId: string }> = rows.length
    ? await db()
        .select({
          planId: items.planId,
          people: sql<number>`count(distinct ${items.personId})`,
          personDays: sql<number>`count(*)`,
          included: sql<number>`sum(case when ${items.excluded}=0 then 1 else 0 end)`,
          excluded: sql<number>`sum(case when ${items.excluded}=1 then 1 else 0 end)`,
          changed: sql<number>`sum(case when ${items.excluded}=0 and ${items.validationRevision}=${plans.inputRevision} and json_extract(${items.previewJson},'$.changed')=1 then 1 else 0 end)`,
          selectedChanged: sql<number>`sum(case when ${items.excluded}=0 and ${items.validationRevision}=${plans.inputRevision} and json_extract(${items.previewJson},'$.selectedChanged')=1 then 1 else 0 end)`,
          errors: sql<number>`sum(case when ${items.excluded}=0 and ${items.validationRevision}=${plans.inputRevision} and exists(select 1 from json_each(json_extract(${items.previewJson},'$.issues')) issue where json_extract(issue.value,'$.severity')='error') then 1 else 0 end)`,
          warnings: sql<number>`sum(case when ${items.excluded}=0 and ${items.validationRevision}=${plans.inputRevision} and exists(select 1 from json_each(json_extract(${items.previewJson},'$.issues')) issue where json_extract(issue.value,'$.severity')='warning') then 1 else 0 end)`,
          active: sql<number>`sum(case when ${items.lifecycle}='active' then 1 else 0 end)`,
          replaced: sql<number>`sum(case when ${items.lifecycle}='replaced' then 1 else 0 end)`,
          withdrawn: sql<number>`sum(case when ${items.lifecycle}='withdrawn' then 1 else 0 end)`,
        })
        .from(items)
        .innerJoin(
          plans,
          and(eq(plans.id, items.planId), eq(plans.companyId, ctx.companyId))
        )
        .where(
          and(
            eq(items.companyId, ctx.companyId),
            sql`${items.planId} in(select value from json_each(${JSON.stringify(rows.map((p) => p.id))}))`
          )
        )
        .groupBy(items.planId)
    : [];
  await current(ctx);
  return {
    items: rows.map((p) => {
      const { planId: _planId, ...c } = summaries.find(
        (s) => s.planId === p.id
      )!;
      return summary(p, c);
    }),
    total: Number(total.n),
    ...page,
  };
}
export async function itemList(ctx: HrContext, raw: Record<string, unknown>) {
  const p = await load(ctx, id.parse(raw.planId)),
    page = paging.parse(raw),
    filter = z
      .enum(['all', 'included', 'excluded', 'errors', 'changed'])
      .parse(raw.filter ?? 'all'),
    personId = raw.personId ? id.parse(raw.personId) : undefined,
    d = raw.date ? date.parse(raw.date) : undefined;
  const condition = and(
    eq(items.companyId, ctx.companyId),
    eq(items.planId, p.id),
    personId ? eq(items.personId, personId) : undefined,
    d ? eq(items.businessDate, d) : undefined,
    filter === 'included'
      ? eq(items.excluded, false)
      : filter === 'excluded'
        ? eq(items.excluded, true)
        : filter === 'errors'
          ? sql`${items.validationRevision}=${p.inputRevision} and exists(select 1 from json_each(json_extract(${items.previewJson},'$.issues')) j where json_extract(j.value,'$.severity')='error')`
          : filter === 'changed'
            ? sql`${items.validationRevision}=${p.inputRevision} and json_extract(${items.previewJson},'$.changed')=1`
            : undefined
  )!;
  const [slice, [count]]: [Item[], Array<{ n: number }>] = await Promise.all([
    db()
      .select()
      .from(items)
      .where(condition)
      .orderBy(items.ordinal)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(items)
      .where(condition),
  ]);
  const people: Array<typeof hrPerson.$inferSelect> = slice.length
    ? await db()
        .select()
        .from(hrPerson)
        .where(
          and(
            eq(hrPerson.companyId, ctx.companyId),
            sql`${hrPerson.id} in(select value from json_each(${JSON.stringify(slice.map((i) => i.personId))}))`
          )
        )
    : [];
  const projected: RosterPlanItem[] = slice.map((i) => {
    const pv = previewValue(p, i),
      person = people.find((v) => v.id === i.personId);
    return {
      id: i.id,
      ordinal: i.ordinal,
      version: i.version,
      available: !!person,
      personId: person?.id ?? null,
      personName: person?.fullName ?? null,
      businessDate: person ? i.businessDate : null,
      lifecycle: i.lifecycle as RosterPlanItem['lifecycle'],
      excluded: i.excluded,
      exclusionReason: i.exclusionReason,
      target: person ? itemTarget(i) : null,
      override: person ? JSON.parse(i.overrideJson) : null,
      isDayOverride: i.isDayOverride,
      reason: person ? i.reason : null,
      replacementSources: person ? JSON.parse(i.replacementsJson) : [],
      before: person ? (pv?.before ?? null) : null,
      after: person ? (pv?.after ?? null) : null,
      dayControl: person ? (pv?.control ?? null) : null,
      issues: person ? (pv?.issues ?? []) : [],
      previewed: !!pv,
      canEdit: !!person && p.status === 'draft',
    };
  });
  await current(ctx);
  return { items: projected, total: Number(count.n), ...page };
}
export async function candidates(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const start = date.parse(raw.startOn),
    end = date.parse(raw.endOn),
    page = paging.parse(raw),
    term = search.parse(raw.search);
  checkRange(start, end);
  if (raw.sourcePlanId) {
    const p = await load(ctx, id.parse(raw.sourcePlanId));
    if (p.status !== 'published')
      throw new HrError('Only a published roster source can be withdrawn.');
    const rows: Array<{
      personId: string;
      name: string;
      personCode: string;
      businessDate: string;
    }> = await db()
      .select({
        personId: items.personId,
        name: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
        businessDate: items.businessDate,
      })
      .from(items)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, items.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(
        and(
          eq(items.companyId, ctx.companyId),
          eq(items.planId, p.id),
          eq(items.lifecycle, 'active'),
          sql`${items.businessDate}>=${start} and ${items.businessDate}<=${end}`,
          term
            ? sql`instr(lower(${hrPerson.fullName}||' '||coalesce(${hrPerson.personnelCode},'')),lower(${term}))>0`
            : undefined
        )
      )
      .orderBy(items.personId, items.businessDate);
    const all = [...new Set(rows.map((r) => r.personId))].map((personId) => {
      const entries = rows.filter((r) => r.personId === personId),
        windows: Array<{ startOn: string; endOn: string }> = [];
      for (const r of entries) {
        const last = windows.at(-1);
        if (last && addDay(last.endOn) === r.businessDate)
          last.endOn = r.businessDate;
        else windows.push({ startOn: r.businessDate, endOn: r.businessDate });
      }
      return {
        id: personId,
        name: entries[0]!.name,
        personCode: entries[0]!.personCode,
        eligibleWindows: windows,
        eligibleDays: entries.length,
      };
    });
    await current(ctx);
    return {
      items: all.slice(
        (page.page - 1) * page.pageSize,
        page.page * page.pageSize
      ),
      total: all.length,
      ...page,
    };
  }
  const kind = sourceKind.parse(raw.sourceKind),
    e = await eligibility(
      ctx,
      kind,
      raw.sourceId ? id.parse(raw.sourceId) : null,
      start,
      end,
      undefined,
      term,
      {
        page: { limit: page.pageSize, offset: (page.page - 1) * page.pageSize },
      }
    ),
    all = candidateDtos(e, start, end);
  await current(ctx);
  return {
    items: all,
    total: e.total,
    ...page,
  };
}
export async function teamList(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const page = paging.parse(raw),
    term = search.parse(raw.search),
    status = raw.status
      ? z.enum(['active', 'inactive']).parse(raw.status)
      : undefined,
    where = and(
      eq(teams.companyId, ctx.companyId),
      status ? eq(teams.status, status) : undefined,
      term
        ? sql`instr(lower(${teams.name}||' '||${teams.code}),lower(${term}))>0`
        : undefined
    )!,
    today = new Intl.DateTimeFormat('en-CA', {
      timeZone: (await calendarConfig(ctx)).definition.timezone,
    }).format(new Date());
  const [rows, [count]] = await Promise.all([
    db()
      .select({
        id: teams.id,
        code: teams.code,
        name: teams.name,
        nameTranslationsJson: teams.nameTranslationsJson,
        status: teams.status,
        version: teams.version,
        activeMembers: sql<number>`(select count(distinct person_id) from hr_schedule_team_member where company_id=${ctx.companyId} and team_id=hr_schedule_team.id and status='active')`,
        futurePublishedPersonDays: sql<number>`(select count(*) from hr_schedule_plan_item i join hr_schedule_plan p on p.id=i.plan_id and p.company_id=i.company_id where i.company_id=${ctx.companyId} and p.source_kind='team' and p.source_id=hr_schedule_team.id and p.status='published' and i.lifecycle='active' and i.business_date>=${today})`,
      })
      .from(teams)
      .where(where)
      .orderBy(teams.name, teams.id)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(teams)
      .where(where),
  ]);
  await current(ctx);
  return {
    items: rows.map(
      ({
        nameTranslationsJson,
        ...r
      }: {
        nameTranslationsJson: string | null;
        [key: string]: unknown;
      }) => ({
        ...r,
        nameTranslations: readTeamTranslations(nameTranslationsJson),
        canEdit: true,
      })
    ),
    total: Number(count.n),
    ...page,
  };
}
export async function memberList(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const teamId = id.parse(raw.teamId),
    page = paging.parse(raw),
    status = raw.status
      ? z.enum(['active', 'cancelled']).parse(raw.status)
      : undefined,
    where = and(
      eq(members.companyId, ctx.companyId),
      eq(members.teamId, teamId),
      status ? eq(members.status, status) : undefined,
      raw.personId ? eq(members.personId, id.parse(raw.personId)) : undefined
    )!,
    today = new Intl.DateTimeFormat('en-CA', {
      timeZone: (await calendarConfig(ctx)).definition.timezone,
    }).format(new Date());
  const [rows, [count]] = await Promise.all([
    db()
      .select({
        id: members.id,
        teamId: members.teamId,
        personId: members.personId,
        personName: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
        startOn: members.startOn,
        endOn: members.endOn,
        status: members.status,
        version: members.version,
        reason: members.reason,
        futurePublishedPersonDays: sql<number>`(select count(*) from hr_schedule_plan_item i join hr_schedule_plan p on p.id=i.plan_id and p.company_id=i.company_id where i.company_id=${ctx.companyId} and p.source_kind='team' and p.source_id=${teamId} and p.status='published' and i.lifecycle='active' and i.person_id=${members.personId} and i.business_date>=${today})`,
      })
      .from(members)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, members.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(where)
      .orderBy(members.startOn, members.id)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(members)
      .where(where),
  ]);
  await current(ctx);
  return {
    items: rows.map((r: any) => ({ ...r, canEdit: true })),
    total: Number(count.n),
    ...page,
  };
}
export async function siteList(ctx: HrContext, raw: Record<string, unknown>) {
  await manager(ctx);
  const page = paging.parse(raw),
    term = search.parse(raw.search),
    where = and(
      eq(hrSite.companyId, ctx.companyId),
      eq(hrSite.status, 'active'),
      raw.id ? eq(hrSite.id, id.parse(raw.id)) : undefined,
      term ? sql`instr(lower(${hrSite.name}),lower(${term}))>0` : undefined
    )!;
  const [rows, [count]] = await Promise.all([
    db()
      .select({ id: hrSite.id, name: hrSite.name })
      .from(hrSite)
      .where(where)
      .orderBy(hrSite.name, hrSite.id)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrSite)
      .where(where),
  ]);
  await current(ctx);
  return { items: rows, total: Number(count.n), ...page };
}

async function authorizedDay(ctx: HrContext, raw: Record<string, unknown>) {
  await reader(ctx);
  const businessDate = date.parse(raw.businessDate),
    p = await person(
      ctx,
      raw.personId ? id.parse(raw.personId) : undefined,
      businessDate
    );
  return { p, businessDate };
}
export async function day(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<RosterDay> {
  const { p, businessDate } = await authorizedDay(ctx, raw),
    calendar = await calendarConfig(ctx),
    data = await loadRoster(ctx, [p.id], businessDate, businessDate),
    cell = data.cells.get(cellKey(p.id, businessDate))!,
    resolution = resolveCell(cell),
    last = resolution.highest.some((c) => (c.rule?.endMinute ?? 0) > 1440)
      ? addDay(businessDate)
      : businessDate;
  await person(ctx, p.id, last);
  await requirePlanningCandidateScope(ctx, cell.candidates);
  const actualDates =
    last === businessDate ? [businessDate] : [businessDate, last];
  const personalCalendar = await loadPersonalCalendar(
    ctx,
    p.id,
    actualDates,
    calendar
  );
  const projected = await protections(ctx, [
      { personId: p.id, businessDate },
      ...(last !== businessDate
        ? [{ personId: p.id, businessDate: last }]
        : []),
    ]),
    historic = await latestHistory(ctx, p.id, businessDate);
  await current(ctx);
  await person(ctx, p.id, businessDate);
  await person(ctx, p.id, last);
  await requirePlanningCandidateScope(ctx, cell.candidates);
  await verifyHistory(ctx, p.id, businessDate, historic);
  return {
    personId: p.id,
    personName: p.fullName,
    businessDate,
    timezone: calendar.definition.timezone,
    scheduleSource: sourceDto(cell),
    dayControl: controlDto(ctx, cell, [
      ...new Set([...projected.values()].flat().map((i) => i.code)),
    ]),
    rule: resolution.selected?.rule ?? null,
    actualDates,
    calendar: scheduleCalendarForReader(
      ctx,
      p.id,
      personalScheduleCalendarDays(personalCalendar.days)
    ),
    candidates: cell.candidates
      .filter(
        (c) =>
          !(c.rule?.endMinute && c.rule.endMinute > 1440) ||
          last !== businessDate ||
          canManage(ctx) ||
          ctx.personId === p.id
      )
      .map(selectedDto),
    latestSnapshotId:
      historic.find((i) => i.type === 'schedule_snapshot')?.id ?? null,
    latestCalculationId:
      historic.find((i) => i.type === 'attendance_calculation')?.id ?? null,
    canReadHistory: true,
  };
}
export async function sourceDetail(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<RosterSourceDetail> {
  const { p, businessDate } = await authorizedDay(ctx, raw),
    type = z.enum(['assignment', 'plan_item']).parse(raw.recordType),
    sourceId = id.parse(raw.id);
  let candidate: Candidate | null = null,
    lifecycle = '',
    rawReason = '',
    publishedAt: number | null = null;
  if (type === 'assignment') {
    const [r] = await db()
      .select({ row: hrScheduleAssignment, shift: hrScheduleShift })
      .from(hrScheduleAssignment)
      .innerJoin(
        hrScheduleShift,
        and(
          eq(hrScheduleShift.id, hrScheduleAssignment.shiftId),
          eq(hrScheduleShift.companyId, ctx.companyId)
        )
      )
      .where(
        and(
          eq(hrScheduleAssignment.companyId, ctx.companyId),
          eq(hrScheduleAssignment.id, sourceId),
          eq(hrScheduleAssignment.personId, p.id),
          sql`${hrScheduleAssignment.originPlanItemId} is null and ${hrScheduleAssignment.startOn}<=${businessDate} and ${hrScheduleAssignment.endOn}>=${businessDate}`
        )
      );
    if (r) {
      candidate = {
        id: r.row.id,
        version: r.row.version,
        kind: 'person',
        targetKind: 'shift',
        rule: dayRule(r.shift, businessDate),
        recordType: 'assignment',
        personId: p.id,
        businessDate,
        row: r.row,
        shift: r.shift,
        planId: null,
        planRevision: null,
        label: '',
        item: null,
      };
      lifecycle = r.row.status;
      rawReason = r.row.reason;
    }
  } else {
    const [r] = await db()
      .select({ item: items, plan: plans })
      .from(items)
      .innerJoin(
        plans,
        and(
          eq(plans.id, items.planId),
          eq(plans.companyId, ctx.companyId),
          eq(plans.status, 'published')
        )
      )
      .where(
        and(
          eq(items.companyId, ctx.companyId),
          eq(items.id, sourceId),
          eq(items.personId, p.id),
          eq(items.businessDate, businessDate),
          sql`${items.lifecycle}<>'staged'`
        )
      );
    if (r) {
      const t = itemTarget(r.item),
        [shift] =
          t?.kind === 'shift'
            ? await db()
                .select()
                .from(hrScheduleShift)
                .where(
                  and(
                    eq(hrScheduleShift.id, t.shiftId),
                    eq(hrScheduleShift.companyId, ctx.companyId)
                  )
                )
            : [],
        [row] = r.item.assignmentId
          ? await db()
              .select()
              .from(hrScheduleAssignment)
              .where(
                and(
                  eq(hrScheduleAssignment.id, r.item.assignmentId),
                  eq(hrScheduleAssignment.companyId, ctx.companyId)
                )
              )
          : [];
      candidate = {
        plannedSiteId: r.item.plannedSiteId,
        planningRunId: r.plan.originPlanningRunId,
        id: r.item.id,
        version: r.item.version,
        kind: r.item.isDayOverride
          ? 'day_override'
          : (r.plan.sourceKind as RosterSourceKind),
        targetKind: t?.kind ?? 'unassigned',
        rule: shift ? dayRule(shift, businessDate, t) : null,
        recordType: 'plan_item',
        personId: p.id,
        businessDate,
        row: row ?? null,
        shift: shift ?? null,
        planId: r.plan.id,
        planRevision: r.plan.revision,
        label: r.plan.sourceLabel,
        labelTranslations: readTeamTranslations(
          r.plan.sourceLabelTranslationsJson
        ),
        item: r.item,
      };
      lifecycle = r.item.lifecycle;
      rawReason = r.item.reason || r.plan.reason;
      publishedAt = r.plan.publishedAt;
    }
  }
  if (!candidate) throw new HrError('Roster source not found.', 404);
  await requirePlanningCandidateScope(ctx, [candidate]);
  if ((candidate.rule?.endMinute ?? 0) > 1440)
    await person(ctx, p.id, addDay(businessDate));
  await current(ctx);
  await person(ctx, p.id, businessDate);
  if ((candidate.rule?.endMinute ?? 0) > 1440)
    await person(ctx, p.id, addDay(businessDate));
  await requirePlanningCandidateScope(ctx, [candidate]);
  return {
    personId: p.id,
    businessDate,
    source: selectedDto(candidate),
    lifecycle,
    rule: candidate.rule,
    reason: canManage(ctx) ? rawReason : null,
    publishedAt,
  };
}
export async function history(ctx: HrContext, raw: Record<string, unknown>) {
  const { p, businessDate } = await authorizedDay(ctx, raw),
    page = paging.parse(raw),
    source = historyUnion(ctx, p.id, businessDate);
  const [entries, [count]]: [
    Array<{ id: string; type: RosterHistoryEntry['type']; createdAt: number }>,
    Array<{ n: number }>,
  ] = await Promise.all([
    db()
      .select({
        id: sql<string>`history.id`,
        type: sql<RosterHistoryEntry['type']>`history.type`,
        createdAt: sql<number>`history.created_at`,
      })
      .from(sql`(${source}) history`)
      .orderBy(sql`history.created_at desc,history.id desc`)
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(sql`(${source}) history`),
  ]);
  await current(ctx);
  await person(ctx, p.id, businessDate);
  const verified = entries.length
    ? await db()
        .select({ id: sql<string>`history.id` })
        .from(sql`(${source}) history`)
        .where(
          sql`history.id in(select value from json_each(${JSON.stringify(entries.map((r) => r.id))}))`
        )
    : [];
  if (verified.length !== entries.length)
    throw new HrError('Roster changed. Refresh and preview again.', 409);
  return {
    items: entries.map((r) => ({
      ...r,
      personId: p.id,
      businessDate,
      canOpenRecord: true,
    })),
    total: Number(count.n),
    ...page,
  };
}
function historyUnion(ctx: HrContext, personId: string, businessDate: string) {
  return sql`
  select id,'schedule_snapshot' type,created_at from hr_schedule_snapshot where company_id=${ctx.companyId} and person_id=${personId} and business_date=${businessDate} and ${rangeScope(ctx, sql`hr_schedule_snapshot.person_id`, sql`hr_schedule_snapshot.business_date`, sql`hr_schedule_snapshot.last_date`)} and ${planningSavedSourceCondition(ctx, sql`hr_schedule_snapshot.person_id`, sql`hr_schedule_snapshot.business_date`, sql`json_extract(hr_schedule_snapshot.preview_json,'$.source.scheduleSource')`)}
  union all
  select id,'attendance_calculation' type,created_at from hr_attendance_calculation where company_id=${ctx.companyId} and person_id=${personId} and business_date=${businessDate} and ${calculationHistoryCondition(ctx, sql`hr_attendance_calculation.person_id`, sql`hr_attendance_calculation.result_json`, sql`hr_attendance_calculation.source_json`)}
`;
}

async function latestHistory(
  ctx: HrContext,
  personId: string,
  businessDate: string
): Promise<Array<{ id: string; type: RosterHistoryEntry['type'] }>> {
  const source = historyUnion(ctx, personId, businessDate);
  return db()
    .select({
      id: sql<string>`ranked.id`,
      type: sql<RosterHistoryEntry['type']>`ranked.type`,
    })
    .from(
      sql`(select history.*,row_number() over(partition by history.type order by history.created_at desc,history.id desc) rank from (${source}) history) ranked`
    )
    .where(sql`ranked.rank=1`);
}
async function verifyHistory(
  ctx: HrContext,
  personId: string,
  businessDate: string,
  entries: Array<{ id: string }>
) {
  if (!entries.length) return;
  const source = historyUnion(ctx, personId, businessDate);
  const verified = await db()
    .select({ id: sql<string>`history.id` })
    .from(sql`(${source}) history`)
    .where(
      sql`history.id in(select value from json_each(${JSON.stringify(entries.map((r) => r.id))}))`
    );
  if (verified.length !== entries.length)
    throw new HrError('Roster changed. Refresh and preview again.', 409);
}
