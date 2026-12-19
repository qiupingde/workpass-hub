import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrWorkLimitPolicy } from '@/config/db/hr-work-limit-schema';
import type {
  PlanningActualUsage,
  PlanningForecast,
} from '@/config/hr/roster-planning';
import type { HrContext } from '@/config/hr/types';

import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { readBatch } from '../read-batch';
import {
  personalScheduleCalendarDays,
  scheduleCalendarForReader,
} from '../scheduling/calendar-projection';
import { timesheetReadCondition } from '../time-access';
import {
  countedStatuses,
  parseWorkLimitPolicy,
  windowFor,
} from '../work-limits/math';
import { readableScopeGroups, requirePlanningScopes, scopeSet } from './access';
import { forecastRosterPerson } from './forecast';
import type { PlanningKernelInput } from './kernel-contract';
import type { StoredPlanningResult } from './runs';
import { canManage, current, dates } from './shared';
import type { PlanningSnapshot } from './sources';

export function proposedKernel(
  snapshot: PlanningSnapshot,
  result: StoredPlanningResult
): PlanningKernelInput {
  const input = structuredClone(snapshot.kernel);
  if (result.kernel.status !== 'feasible') return input;
  for (const a of result.kernel.assignments.filter((a) => a.source === 'new')) {
    const d = input.demands.find((d) => d.id === a.demandId)!;
    input.fixedDuties.push({
      id: result.choices.find(
        (c) => c.demandId === d.id && c.slot === a.position
      )?.planItemId
        ? `${result.choices.find((c) => c.demandId === d.id && c.slot === a.position)!.planItemId}:${d.businessDate}`
        : `planning:${d.id}:${a.position}`,
      personId: a.personId,
      businessDate: d.businessDate,
      siteId: d.siteId,
      shiftId: d.shiftId,
      rule: d.rule,
    });
  }
  return input;
}
export async function actualUsage(
  ctx: HrContext,
  personId: string,
  startOn: string,
  endOn: string
): Promise<PlanningActualUsage> {
  const base = {
    observedAt: Date.now(),
    policyId: null,
    policyRevision: null,
    enforcementStage: null,
    countedStatuses: [],
    windows: [],
  };
  const [policy] = await db()
    .select()
    .from(hrWorkLimitPolicy)
    .where(
      and(
        eq(hrWorkLimitPolicy.companyId, ctx.companyId),
        eq(hrWorkLimitPolicy.isCurrent, 1),
        eq(hrWorkLimitPolicy.status, 'published')
      )
    );
  if (!policy) return { ...base, status: 'not_configured' };
  const def = parseWorkLimitPolicy(JSON.parse(policy.definitionJson)),
    statuses = countedStatuses(def.enforcementStage),
    windows = new Map<
      string,
      {
        window: 'day' | 'week' | 'month';
        metric: 'work_minutes' | 'overtime_minutes';
        startOn: string;
        endOn: string;
        maximumMinutes: number;
      }
    >();
  for (const rule of def.rules)
    for (const date of dates(startOn, endOn)) {
      const w = windowFor(date, rule.window, def.weekStartsOn);
      windows.set(`${rule.window}:${rule.metric}:${w.startDate}`, {
        window: rule.window,
        metric: rule.metric,
        startOn: w.startDate,
        endOn: w.endDate,
        maximumMinutes: rule.maxMinutes,
      });
    }
  const ws = [...windows.values()],
    earliest = ws.reduce((a, w) => (w.startOn < a ? w.startOn : a), startOn),
    latest = ws.reduce((a, w) => (w.endOn > a ? w.endOn : a), endOn),
    where = and(
      eq(hrTimesheet.companyId, ctx.companyId),
      eq(hrTimesheet.personId, personId),
      sql`${hrTimesheet.date}>=${earliest} and ${hrTimesheet.date}<=${latest} and ${hrTimesheet.status} in(select value from json_each(${JSON.stringify(statuses)}))`
    )!,
    [hidden, totals]: [
      Array<{ total: number }>,
      Array<{ index: number; minutes: number }>,
    ] = await readBatch([
      db()
        .select({ total: sql<number>`count(*)` })
        .from(hrTimesheet)
        .where(and(where, sql`not (${timesheetReadCondition(ctx)})`)),
      db()
        .select({
          index: sql<number>`cast(w.key as integer)`,
          minutes: sql<number>`(select coalesce(sum(case json_extract(w.value,'$.metric') when 'work_minutes' then ${hrTimesheet.normalMinutes}+${hrTimesheet.otMinutes} else ${hrTimesheet.otMinutes} end),0) from ${hrTimesheet} where ${where} and ${hrTimesheet.date}>=json_extract(w.value,'$.startOn') and ${hrTimesheet.date}<=json_extract(w.value,'$.endOn'))`,
        })
        .from(sql`json_each(${JSON.stringify(ws)}) w`),
    ]);
  if (Number(hidden[0]?.total ?? 0) !== 0)
    return { ...base, status: 'withheld' };
  return {
    status: 'available',
    observedAt: Date.now(),
    policyId: policy.id,
    policyRevision: policy.revision,
    enforcementStage: def.enforcementStage,
    countedStatuses: [...statuses],
    windows: ws.map((w, i) => ({
      ...w,
      actualMinutes: Number(
        totals.find((t) => Number(t.index) === i)?.minutes ?? 0
      ),
    })),
  };
}
export async function forecastProjection(
  ctx: HrContext,
  snapshot: PlanningSnapshot,
  personId: string,
  options: {
    result?: StoredPlanningResult;
    snapshot: boolean;
    sourceCurrent: boolean | null;
  }
): Promise<PlanningForecast> {
  const kernel = options.result
      ? proposedKernel(snapshot, options.result)
      : snapshot.kernel,
    scopes = scopeSet(kernel, personId, kernel.startOn, kernel.endOn);
  await requirePlanningScopes(ctx, personId, scopes);
  const pure = forecastRosterPerson(kernel, personId),
    windows = [],
    permissions =
      canManage(ctx) || ctx.personId === personId
        ? pure.windows.map(() => true)
        : await readableScopeGroups(
            ctx,
            personId,
            pure.windows.map((w) =>
              scopeSet(kernel, personId, w.startOn, w.endOn)
            )
          );
  for (const [index, w] of pure.windows.entries()) {
    const permitted = permissions[index];
    windows.push({
      window: w.window,
      startOn: w.startOn,
      endOn: w.endOn,
      plannedNetMinutes: permitted ? w.plannedNetMinutes : null,
      maximumNetMinutes: w.maxMinutes,
      overByMinutes: permitted ? w.overByMinutes : null,
      complete: permitted && w.coverageComplete && w.plannedNetMinutes !== null,
    });
  }
  const actual = await actualUsage(ctx, personId, kernel.startOn, kernel.endOn);
  // PH classification is an explicit current display fact. The solver consumes
  // planned intervals only, so it does not infer PH overtime or change net work.
  // Historical runs intentionally receive no overlay from current configuration.
  const personalCalendar =
    !options.snapshot && pure.days.length
      ? await loadPersonalCalendar(
          ctx,
          personId,
          pure.days.map((d) => d.date)
        )
      : null;
  const calendar = new Map(
    scheduleCalendarForReader(
      ctx,
      personId,
      personalScheduleCalendarDays(personalCalendar?.days ?? [])
    ).map((d) => [d.date, d])
  );
  await requirePlanningScopes(ctx, personId, scopes);
  await current(ctx);
  return {
    personId,
    personName: snapshot.people.find((p) => p.id === personId)?.fullName ?? '',
    startOn: kernel.startOn,
    endOn: kernel.endOn,
    timezone: snapshot.timezone,
    measurementBasis: 'local_clock_minutes',
    snapshot: options.snapshot,
    sourceCurrent: options.sourceCurrent,
    plannedNetMinutes: pure.totalPlannedNetMinutes,
    plannedOvertime: 'not_inferred',
    days: pure.days.map((d) => ({
      date: d.date,
      ...(calendar.has(d.date) ? { calendar: calendar.get(d.date)! } : {}),
      plannedNetMinutes: d.plannedNetMinutes,
      status: d.plannedNetMinutes === null ? 'unknown' : 'known',
      issueCodes: d.unknownCodes,
    })),
    windows,
    actualUsage: actual,
    issues: [],
  };
}
