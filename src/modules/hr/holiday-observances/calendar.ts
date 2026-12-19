import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrPersonalHolidayObservance as observances,
  hrHolidayOccurrence as occurrences,
  hrPersonalCalendarDayRevision as revisionsTable,
} from '@/config/db/hr-holiday-observance-schema';
import { hrLeaveCalendar } from '@/config/db/hr-leave-management-schema';
import type { PersonalCalendarDay } from '@/config/hr/holiday-observances';
import type { LeaveCalendarDefinition } from '@/config/hr/leave-management';
import type { HrContext } from '@/config/hr/types';

import { calendarDefinition } from '../leave-management/shared';
import { readBatch } from '../read-batch';
import {
  personalCalendarSemantics,
  resolvePersonalCalendarDays,
} from './resolution';
import { CHANGED, date, hash, holidayGuard, HrError } from './shared';

export interface LoadedCalendarConfiguration {
  version: number;
  definition: LeaveCalendarDefinition;
}
export interface PreparedPersonalCalendar {
  days: PersonalCalendarDay[];
  revisions: Array<{ date: string; version: number }>;
  hasPersonalHistory: boolean;
  semanticFingerprint: string;
  confirmationFingerprint: string;
  guards(): AtomicStep[];
  /** Internal source rows, never a public authorization grant. */
  calendar: LoadedCalendarConfiguration;
  occurrenceRows: Array<typeof occurrences.$inferSelect>;
  observanceRows: Array<typeof observances.$inferSelect>;
  condition: SQL;
}

/** Read-only assembly. Callers retain their existing person/site/date authorization. */
export async function loadPersonalCalendar(
  ctx: HrContext,
  personId: string,
  requested: readonly string[],
  provided?: LoadedCalendarConfiguration
): Promise<PreparedPersonalCalendar> {
  const dates = [...new Set(requested.map((v) => date.parse(v)))].sort();
  if (!dates.length || dates.length > 366)
    throw new HrError('Select a supported personal holiday date range.');
  const encodedDates = JSON.stringify(dates);
  const touches = sql`(o.original_on in (select value from json_each(${encodedDates})) or o.observed_on in (select value from json_each(${encodedDates})))`;
  const obsWhere = sql`o.company_id=${ctx.companyId} and o.person_id=${personId} and o.status='confirmed' and ${touches}`;
  const rootWhere = sql`r.company_id=${ctx.companyId} and (r.original_on in (select value from json_each(${encodedDates})) or r.id in (select o.occurrence_id from hr_personal_holiday_observance o where ${obsWhere}))`;
  const q = db();
  const [configs, rootRows, observedRows, dayRows] = await readBatch<
    [
      Array<{
        timezone: string;
        definitionJson: string | null;
        version: number | null;
      }>,
      Array<typeof occurrences.$inferSelect>,
      Array<typeof observances.$inferSelect>,
      Array<typeof revisionsTable.$inferSelect>,
    ]
  >([
    q
      .select({
        timezone: hrCompany.timezone,
        definitionJson: hrLeaveCalendar.definitionJson,
        version: hrLeaveCalendar.version,
      })
      .from(hrCompany)
      .leftJoin(hrLeaveCalendar, eq(hrLeaveCalendar.companyId, hrCompany.id))
      .where(eq(hrCompany.id, ctx.companyId)),
    q
      .select()
      .from(occurrences)
      .where(
        sql`${occurrences.id} in (select r.id from hr_holiday_occurrence r where ${rootWhere})`
      )
      .orderBy(occurrences.id),
    q
      .select()
      .from(observances)
      .where(
        sql`${observances.id} in (select o.id from hr_personal_holiday_observance o where ${obsWhere})`
      )
      .orderBy(observances.id),
    q
      .select()
      .from(revisionsTable)
      .where(
        and(
          eq(revisionsTable.companyId, ctx.companyId),
          eq(revisionsTable.personId, personId),
          sql`${revisionsTable.date} in (select value from json_each(${encodedDates}))`
        )
      )
      .orderBy(revisionsTable.date),
  ]);
  const config = configs[0];
  if (!config) throw new HrError('Company not found.', 404);
  const definition = config.definitionJson
    ? calendarDefinition.parse(JSON.parse(config.definitionJson))
    : { timezone: config.timezone, holidays: [], workingDates: [] };
  const calendar = { version: config.version ?? 0, definition };
  if (
    provided &&
    (provided.version !== calendar.version ||
      hash(provided.definition) !== hash(calendar.definition))
  )
    throw new HrError(CHANGED, 409);
  const revisions = dates.map((day) => ({
    date: day,
    version: dayRows.find((r) => r.date === day)?.version ?? 0,
  }));
  const rootsJson = JSON.stringify(rootRows.map((r) => [r.id, r.version]));
  const observedJson = JSON.stringify(
    observedRows.map((r) => [r.id, r.version])
  );
  const revisionJson = JSON.stringify(revisions);
  // Count + exact id/version matching protects additions/removals as well as edits.
  // Missing day revision is represented by zero and is guarded, never ignored.
  const condition = sql`
    exists(select 1 from hr_company c where c.id=${ctx.companyId} and c.timezone=${config.timezone})
    and coalesce((select c.version from hr_leave_calendar c where c.company_id=${ctx.companyId}),0)=${calendar.version}
    and (select count(*) from hr_holiday_occurrence r where ${rootWhere})=${rootRows.length}
    and not exists(select 1 from hr_holiday_occurrence r where ${rootWhere} and not exists(select 1 from json_each(${rootsJson}) j where json_extract(j.value,'$[0]')=r.id and json_extract(j.value,'$[1]')=r.version))
    and (select count(*) from hr_personal_holiday_observance o where ${obsWhere})=${observedRows.length}
    and not exists(select 1 from hr_personal_holiday_observance o where ${obsWhere} and not exists(select 1 from json_each(${observedJson}) j where json_extract(j.value,'$[0]')=o.id and json_extract(j.value,'$[1]')=o.version))
    and not exists(select 1 from json_each(${revisionJson}) j where coalesce((select d.version from hr_personal_calendar_day_revision d where d.company_id=${ctx.companyId} and d.person_id=${personId} and d.date=json_extract(j.value,'$.date')),0)<>json_extract(j.value,'$.version'))`;
  const [check] = await q
    .select({ valid: sql<number>`case when ${condition} then 1 else 0 end` })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (!check?.valid) throw new HrError(CHANGED, 409);
  const days = resolvePersonalCalendarDays({
    dates,
    calendar: definition,
    occurrences: rootRows.map((r) => ({
      id: r.id,
      version: r.version,
      originalOn: r.originalOn,
      status: r.status as 'active' | 'retired',
    })),
    observances: observedRows,
  });
  const semanticFingerprint = hash(personalCalendarSemantics(days));
  return {
    days,
    revisions,
    calendar,
    occurrenceRows: rootRows,
    observanceRows: observedRows,
    condition,
    hasPersonalHistory:
      revisions.some((r) => r.version > 0) || observedRows.length > 0,
    semanticFingerprint,
    confirmationFingerprint: hash({
      personId,
      dates,
      calendarVersion: calendar.version,
      semanticFingerprint,
      revisions,
      roots: rootRows.map((r) => [r.id, r.version]),
      observations: observedRows.map((r) => [r.id, r.version]),
    }),
    guards: () => [holidayGuard(ctx, condition)],
  };
}
