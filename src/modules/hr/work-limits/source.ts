import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import { hrWorkLimitDayRevision as days } from '@/config/db/hr-work-limit-schema';
import type { HrContext } from '@/config/hr/types';
import type {
  WorkLimitTimeStatus,
  WorkLimitWindowDelta,
} from '@/config/hr/work-limits';

import { limitGuard } from './shared';

export interface WorkLimitDay {
  personId: string;
  date: string;
}
export interface WorkLimitDayVersion extends WorkLimitDay {
  revision: number;
}
export function uniqueDays(input: WorkLimitDay[]) {
  return [
    ...new Map(input.map((v) => [`${v.personId}:${v.date}`, v])).values(),
  ].sort((a, b) =>
    `${a.personId}:${a.date}`.localeCompare(`${b.personId}:${b.date}`)
  );
}
export function windowDays(windows: WorkLimitWindowDelta[]): WorkLimitDay[] {
  const dates: WorkLimitDay[] = [];
  for (const w of windows) {
    const start = Date.parse(`${w.startDate}T00:00:00.000Z`),
      end = Date.parse(`${w.endDate}T00:00:00.000Z`);
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start > end ||
      (end - start) / 86400000 > 30
    )
      throw new Error('Invalid work-limit source window');
    for (let at = start; at <= end; at += 86400000)
      dates.push({
        personId: w.personId,
        date: new Date(at).toISOString().slice(0, 10),
      });
  }
  return uniqueDays(dates);
}
export async function dayVersions(
  ctx: HrContext,
  dates: WorkLimitDay[]
): Promise<WorkLimitDayVersion[]> {
  return dayVersionQuery(ctx, dates);
}
export function dayVersionQuery(ctx: HrContext, dates: WorkLimitDay[]) {
  const wanted = uniqueDays(dates);
  return db()
    .select({
      personId: sql<string>`json_extract(j.value,'$.personId')`,
      date: sql<string>`json_extract(j.value,'$.date')`,
      revision: sql<number>`coalesce((select ${days.revision} from ${days} where ${days.companyId}=${ctx.companyId} and ${days.personId}=json_extract(j.value,'$.personId') and ${days.date}=json_extract(j.value,'$.date')),0)`,
    })
    .from(sql`json_each(${JSON.stringify(wanted)}) j`);
}
export function dayVersionCondition(
  ctx: HrContext,
  versions: WorkLimitDayVersion[]
) {
  return sql`not exists(select 1 from json_each(${JSON.stringify(versions)}) j where coalesce((select ${days.revision} from ${days} where ${days.companyId}=${ctx.companyId} and ${days.personId}=json_extract(j.value,'$.personId') and ${days.date}=json_extract(j.value,'$.date')),0)<>json_extract(j.value,'$.revision'))`;
}
export function workLimitRevisionSteps(
  q: any,
  ctx: HrContext,
  affected: WorkLimitDay[],
  condition: SQL = sql`1`
): AtomicStep[] {
  const payload = JSON.stringify(uniqueDays(affected));
  if (!affected.length) return [];
  return [
    q
      .insert(days)
      .select(
        q
          .select({
            companyId: sql`${ctx.companyId}`,
            personId: sql`json_extract(value,'$.personId')`,
            date: sql`json_extract(value,'$.date')`,
            revision: sql`1`,
          })
          .from(sql`json_each(${payload})`)
          .where(condition)
      )
      .onConflictDoUpdate({
        target: [days.companyId, days.personId, days.date],
        set: { revision: sql`${days.revision}+1` },
      }),
  ];
}
export function windowSum(
  ctx: HrContext,
  statuses: readonly WorkLimitTimeStatus[],
  windowAlias = 'w'
) {
  // The alias is internal constant, never request text.
  const w = sql.raw(`${windowAlias}.value`);
  return sql`(select coalesce(sum(case json_extract(${w},'$.metric') when 'work_minutes' then ${hrTimesheet.normalMinutes}+${hrTimesheet.otMinutes} else ${hrTimesheet.otMinutes} end),0) from ${hrTimesheet} where ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=json_extract(${w},'$.personId') and ${hrTimesheet.date} between json_extract(${w},'$.startDate') and json_extract(${w},'$.endDate') and ${hrTimesheet.status} in(${sql.join(
    statuses.map((s) => sql`${s}`),
    sql`, `
  )}))`;
}
export async function windowTotals(
  ctx: HrContext,
  statuses: readonly WorkLimitTimeStatus[],
  windows: WorkLimitWindowDelta[]
) {
  const rows: Array<{ index: number; minutes: number }> =
    await windowTotalQuery(ctx, statuses, windows);
  return rows.sort((a, b) => a.index - b.index).map((r) => Number(r.minutes));
}
export function windowTotalQuery(
  ctx: HrContext,
  statuses: readonly WorkLimitTimeStatus[],
  windows: WorkLimitWindowDelta[]
) {
  return db()
    .select({
      index: sql<number>`cast(w.key as integer)`,
      minutes: windowSum(ctx, statuses),
    })
    .from(sql`json_each(${JSON.stringify(windows)}) w`);
}
export const sourceGuard = (ctx: HrContext, versions: WorkLimitDayVersion[]) =>
  limitGuard(ctx, dayVersionCondition(ctx, versions));
