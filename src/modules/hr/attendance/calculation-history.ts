import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  hrAttendanceCorrection,
  hrAttendanceEvent,
} from '@/config/db/hr-attendance-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { planningSavedSourceCondition } from '../roster/planning-scope-sql';
import {
  assertAttendanceScopes,
  attendanceScopeCondition,
  type AttendanceScope,
} from './access';
import { addDay, date } from './shared';

/** Read frozen spans, including C2 day-pattern overrides; never infer an old span from today's roster. */
export function savedCalculationDates(saved: AttendanceCalculation): string[] {
  const businessDate = date.parse(saved.businessDate);
  const weekday = new Date(businessDate + 'T00:00:00Z').getUTCDay() || 7;
  const source = saved.source.scheduleSource;
  const rule =
    source && Object.hasOwn(source, 'effectiveRule')
      ? source.effectiveRule
      : saved.shift?.definition.days.find((day) => day.weekday === weekday);
  const end = Math.max(
    0,
    rule?.endMinute ?? 0,
    ...saved.observed.map((i) => i.endMinute),
    ...saved.actualBreaks.map((i) => i.endMinute)
  );
  if (!Number.isInteger(end) || end < 0 || end > 2880)
    throw new HrError('Saved calculation range is unavailable.', 409);
  return end > 1440 ? [businessDate, addDay(businessDate)] : [businessDate];
}

/** Raw event locations and approved correction scopes are historical evidence, unlike mutable outcomes. */
export async function calculationHistoryScopes(
  ctx: HrContext,
  saved: AttendanceCalculation,
  frozenScopes?: AttendanceScope[]
): Promise<AttendanceScope[]> {
  const days = savedCalculationDates(saved);
  const scopes: AttendanceScope[] = days.map((date) => ({
    date,
    siteId: null,
  }));
  const planning = saved.source.scheduleSource;
  if (planning?.selected?.planningRunId) {
    const siteId = planning.selected.plannedSiteId,
      end = planning.effectiveRule?.endMinute;
    if (!siteId || !Number.isInteger(end) || end! < 1 || end! > 2880)
      throw new HrError('Saved calculation scope is unavailable.', 409);
    scopes.push({ date: saved.businessDate, siteId });
    if (end! > 1440) scopes.push({ date: addDay(saved.businessDate), siteId });
  }
  const eventIds = [...new Set(saved.eventIds)],
    correctionIds = [...new Set(saved.correctionIds)];
  const events: Array<{
    id: string;
    businessDate: string;
    siteId: string | null;
  }> = eventIds.length
    ? await db()
        .select({
          id: hrAttendanceEvent.id,
          businessDate: hrAttendanceEvent.businessDate,
          siteId: hrAttendanceEvent.siteId,
        })
        .from(hrAttendanceEvent)
        .where(
          and(
            eq(hrAttendanceEvent.companyId, ctx.companyId),
            eq(hrAttendanceEvent.personId, saved.personId),
            sql`${hrAttendanceEvent.id} in (select value from json_each(${JSON.stringify(eventIds)}))`
          )
        )
    : [];
  const corrections: Array<{ id: string; scopeJson: string }> =
    correctionIds.length
      ? await db()
          .select({
            id: hrAttendanceCorrection.id,
            scopeJson: hrAttendanceCorrection.scopeJson,
          })
          .from(hrAttendanceCorrection)
          .where(
            and(
              eq(hrAttendanceCorrection.companyId, ctx.companyId),
              eq(hrAttendanceCorrection.personId, saved.personId),
              sql`${hrAttendanceCorrection.id} in (select value from json_each(${JSON.stringify(correctionIds)}))`
            )
          )
      : [];
  if (
    events.length !== eventIds.length ||
    corrections.length !== correctionIds.length
  )
    throw new HrError('Saved attendance evidence is unavailable.', 404);
  scopes.push(
    ...events.map((event) => ({
      date: event.businessDate,
      siteId: event.siteId,
    }))
  );
  for (const correction of corrections)
    scopes.push(...(JSON.parse(correction.scopeJson) as AttendanceScope[]));
  if (frozenScopes !== undefined) {
    if (
      !Array.isArray(frozenScopes) ||
      !frozenScopes.length ||
      frozenScopes.some(
        (scope) =>
          !date.safeParse(scope.date).success ||
          (scope.siteId !== null && typeof scope.siteId !== 'string')
      )
    )
      throw new HrError('Saved calculation scope is unavailable.', 409);
    scopes.push(...frozenScopes);
  } else {
    // Old records lack the exact historical site/date map. Require every historical site
    // across the saved span rather than grant access through an unrelated next-day site.
    const sites = [
      ...new Set(
        scopes.flatMap((scope) => (scope.siteId ? [scope.siteId] : []))
      ),
    ];
    for (const day of days)
      for (const siteId of sites) scopes.push({ date: day, siteId });
  }
  return [
    ...new Map(
      scopes.map((scope) => [`${scope.date}:${scope.siteId ?? ''}`, scope])
    ).values(),
  ];
}
export async function assertCalculationHistoryScope(
  ctx: HrContext,
  personId: string,
  scopes: AttendanceScope[]
) {
  await assertAttendanceScopes(ctx, personId, scopes);
}

/** Same authorization before COUNT/OFFSET, without loading or parsing an unbounded history in JavaScript. */
export function calculationHistoryCondition(
  ctx: HrContext,
  personId: SQL,
  resultJson: SQL,
  sourceJson?: SQL
): SQL {
  const businessDate = sql`json_extract(${resultJson},'$.businessDate')`;
  const weekday = sql`case strftime('%w',${businessDate}) when '0' then 7 else cast(strftime('%w',${businessDate}) as integer) end`;
  const ruleEnd = sql`case when json_type(${resultJson},'$.source.scheduleSource.effectiveRule') is not null then json_extract(${resultJson},'$.source.scheduleSource.effectiveRule.endMinute') else (select json_extract(history_rule.value,'$.endMinute') from json_each(${resultJson},'$.shift.definition.days') history_rule where json_extract(history_rule.value,'$.weekday')=${weekday} limit 1) end`;
  const end = sql`max(coalesce(${ruleEnd},0),coalesce((select max(json_extract(history_interval.value,'$.endMinute')) from json_each(${resultJson},'$.observed') history_interval),0),coalesce((select max(json_extract(history_break.value,'$.endMinute')) from json_each(${resultJson},'$.actualBreaks') history_break),0))`;
  const frozen = sourceJson ?? sql`'{}'`;
  const allowed = sql`case when history_scope.site_id is null then ${attendanceScopeCondition(ctx, personId, sql`history_scope.business_date`)} else ${attendanceScopeCondition(ctx, personId, sql`history_scope.business_date`, sql`history_scope.site_id`)} end`;
  // One normalized scope relation keeps the D1 expression tree shallow as well as
  // ensuring every row is checked by precisely the same site/date predicate.
  return sql`${planningSavedSourceCondition(ctx, personId, businessDate, sql`json_extract(${resultJson},'$.source.scheduleSource')`)} and json_extract(${resultJson},'$.personId')=${personId} and exists(
    with history_span as materialized (select ${end} last_minute),
    history_events as materialized (select e.id,e.business_date,e.site_id from ${hrAttendanceEvent} e where e.company_id=${ctx.companyId} and e.person_id=${personId} and e.id in(select value from json_each(${resultJson},'$.eventIds'))),
    history_corrections as materialized (select c.id,c.scope_json from ${hrAttendanceCorrection} c where c.company_id=${ctx.companyId} and c.person_id=${personId} and c.id in(select value from json_each(${resultJson},'$.correctionIds'))),
    history_corrected_scopes as materialized (select json_extract(s.value,'$.date') business_date,json_extract(s.value,'$.siteId') site_id from history_corrections c,json_each(c.scope_json) s),
    history_frozen_scopes as materialized (select json_extract(s.value,'$.date') business_date,json_extract(s.value,'$.siteId') site_id from json_each(${frozen},'$.readScopes') s),
    history_days as materialized (select ${businessDate} business_date union select date(${businessDate},'+1 day') from history_span where last_minute>1440),
    history_sites as materialized (select site_id from history_events union select site_id from history_corrected_scopes where site_id is not null),
    history_scopes as materialized (
      select business_date,null site_id from history_days
      union select business_date,site_id from history_events
      union select business_date,site_id from history_corrected_scopes
      union select business_date,site_id from history_frozen_scopes
      union select d.business_date,s.site_id from history_days d cross join history_sites s where json_type(${frozen},'$.readScopes') is null
    )
    select 1 from history_span where typeof(last_minute)='integer' and last_minute between 0 and 2880
      and (select count(*) from history_events)=(select count(distinct value) from json_each(${resultJson},'$.eventIds'))
      and (select count(*) from history_corrections)=(select count(distinct value) from json_each(${resultJson},'$.correctionIds'))
      and (json_type(${frozen},'$.readScopes') is null or (json_type(${frozen},'$.readScopes')='array' and (select count(*) from history_frozen_scopes)>0))
      and not exists(select 1 from history_scopes history_scope where not(${allowed}))
  )`;
}
