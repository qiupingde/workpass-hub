import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import type { AtomicStep } from '@/core/db/atomic';
import {
  hrAttendanceCalculation as calculations,
  hrAttendanceTimesheetLink as links,
} from '@/config/db/hr-attendance-schema';
import { hrPersonalCalendarDayRevision as revisions } from '@/config/db/hr-holiday-observance-schema';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { HrContext } from '@/config/hr/types';

import { savedCalculationDates } from '../attendance/calculation-history';
import { HrError } from '../core';
import { loadPersonalCalendar } from '../holiday-observances/calendar';
import { holidayGuard } from '../holiday-observances/shared';
import {
  personalScheduleCalendarDays,
  scheduleCalendarSemantics,
} from '../scheduling/calendar-projection';
import { stable } from './write';

const CHANGED =
  'The personal holiday source for this time entry changed. Recalculate the attendance source before submitting or approving it.';

/**
 * A manually entered total does not claim a PH classification. It still guards
 * the personal day revision while entering submitted/approved history. Derived
 * rows also compare their immutable saved classification, including the prior
 * business date for overnight work. Reject/void and successful receipt replay
 * deliberately do not call this preparation, so obsolete sources can be resolved.
 */
export async function prepareTimeHolidayGuards(
  ctx: HrContext,
  time: Pick<
    typeof hrTimesheet.$inferSelect,
    'id' | 'personId' | 'date' | 'version'
  >
) {
  const [row] = await db()
    .select({
      timeVersion: hrTimesheet.version,
      dayVersion: revisions.version,
      link: links,
      calculation: calculations,
    })
    .from(hrTimesheet)
    .leftJoin(links, eq(links.timesheetId, hrTimesheet.id))
    .leftJoin(calculations, eq(calculations.id, links.calculationId))
    .leftJoin(
      revisions,
      and(
        eq(revisions.companyId, hrTimesheet.companyId),
        eq(revisions.personId, hrTimesheet.personId),
        eq(revisions.date, hrTimesheet.date)
      )
    )
    .where(
      and(
        eq(hrTimesheet.id, time.id),
        eq(hrTimesheet.companyId, ctx.companyId),
        eq(hrTimesheet.personId, time.personId),
        eq(hrTimesheet.date, time.date)
      )
    );
  if (!row || row.timeVersion !== time.version) throw new HrError(CHANGED, 409);
  const where = sql`${links.timesheetId}=${time.id}`;
  const sourceCondition: SQL = row.link
    ? sql`exists(select 1 from ${links} where ${where} and ${links.id}=${row.link.id} and ${links.companyId}=${ctx.companyId} and ${links.personId}=${time.personId} and ${links.calculationId} is ${row.link.calculationId} and ${links.timesheetVersion}=${row.link.timesheetVersion})`
    : sql`not exists(select 1 from ${links} where ${where})`;
  const guards: AtomicStep[] = [
    holidayGuard(
      ctx,
      sql`
    coalesce((select ${revisions.version} from ${revisions}
      where ${revisions.companyId}=${ctx.companyId} and ${revisions.personId}=${time.personId} and ${revisions.date}=${time.date}),0)=${row.dayVersion ?? 0}
    and ${sourceCondition}`,
      CHANGED
    ),
  ];
  if (
    row.link &&
    (row.link.companyId !== ctx.companyId ||
      row.link.personId !== time.personId)
  )
    throw new HrError(CHANGED, 409);
  if (!row.link?.calculationId) return guards;
  const calculation = row.calculation;
  if (
    !calculation ||
    calculation.companyId !== ctx.companyId ||
    calculation.personId !== time.personId
  )
    throw new HrError(CHANGED, 409);
  let saved: AttendanceCalculation;
  let dates: string[];
  try {
    saved = JSON.parse(calculation.resultJson) as AttendanceCalculation;
    dates = savedCalculationDates(saved);
    if (
      saved.personId !== time.personId ||
      saved.businessDate !== calculation.businessDate ||
      !dates.includes(time.date) ||
      !Array.isArray(saved.calendar)
    )
      throw new Error('Invalid saved source');
  } catch {
    throw new HrError(CHANGED, 409);
  }
  const current = await loadPersonalCalendar(ctx, time.personId, dates);
  const actual = personalScheduleCalendarDays(current.days);
  if (
    stable(scheduleCalendarSemantics(actual)) !==
    stable(
      scheduleCalendarSemantics(
        saved.calendar.filter((d) => dates.includes(d.date))
      )
    )
  )
    throw new HrError(CHANGED, 409);
  guards.push(
    ...current.guards(),
    holidayGuard(
      ctx,
      sql`
    exists(select 1 from ${calculations} where ${calculations.id}=${calculation.id}
      and ${calculations.companyId}=${ctx.companyId} and ${calculations.personId}=${time.personId}
      and ${calculations.fingerprint}=${calculation.fingerprint} and ${calculations.resultJson}=${calculation.resultJson})`,
      CHANGED
    )
  );
  return guards;
}
