import type { PersonalCalendarDay } from '@/config/hr/holiday-observances';
import type { ScheduleCalendarDay } from '@/config/hr/scheduling';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { personalCalendarSemantics } from '../holiday-observances/resolution';

/** Preserve the legacy shape on dates without a personal relationship. Historical
 * snapshots are never upgraded from today's source; only new reads use this. */
export function personalScheduleCalendarDays(
  days: readonly PersonalCalendarDay[]
): ScheduleCalendarDay[] {
  return days.map((day) => {
    if (
      day.holiday === null ||
      day.workingOverride === null ||
      day.classification === 'conflict'
    )
      throw new HrError(
        'Personal holiday calendar sources conflict. Ask HR to resolve them before continuing.',
        409
      );
    const personal = day.sources.some((s) => s.kind === 'personal_observance');
    return {
      date: day.date,
      holiday: day.holiday,
      holidayName: null,
      workingOverride: day.workingOverride,
      ...(personal
        ? {
            holidaySource: day.sources.map((s) => ({ ...s })),
            personalCalendarDay: {
              ...day,
              sources: day.sources.map((s) => ({ ...s })),
              reasonCodes: [...day.reasonCodes],
            },
          }
        : {}),
    };
  });
}

/** UI open-record capability and source version counters are not work semantics.
 * The caller separately guards the exact prepared source/day revisions at commit. */
export function scheduleCalendarSemantics(
  days: readonly ScheduleCalendarDay[]
) {
  return days.map((day) => ({
    date: day.date,
    holiday: day.holiday,
    holidayName: day.holidayName,
    workingOverride: day.workingOverride,
    ...(day.personalCalendarDay
      ? {
          personalCalendarDay: personalCalendarSemantics([
            day.personalCalendarDay,
          ])[0],
        }
      : {}),
  }));
}

/** Revalidate navigation capability without replacing a single historical fact. */
export function scheduleCalendarForReader(
  ctx: HrContext,
  personId: string,
  days: readonly ScheduleCalendarDay[]
): ScheduleCalendarDay[] {
  const allowed =
    ctx.permissions.includes('holiday.manage') ||
    (ctx.personId === personId && ctx.permissions.includes('self.read'));
  const project = (
    sources: NonNullable<ScheduleCalendarDay['holidaySource']>
  ) =>
    sources.map((source) => ({
      ...source,
      canOpenRecord:
        allowed &&
        source.kind === 'personal_observance' &&
        !!source.observanceId,
    }));
  return days.map((day) => ({
    ...day,
    ...(day.holidaySource ? { holidaySource: project(day.holidaySource) } : {}),
    ...(day.personalCalendarDay
      ? {
          personalCalendarDay: {
            ...day.personalCalendarDay,
            sources: project(day.personalCalendarDay.sources),
          },
        }
      : {}),
  }));
}
