import { useState } from 'react';

import type { ScheduleMonth } from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';

import { ht } from '../holiday-observances/common';
import { PersonalDay } from '../holiday-observances/day-explanation';
import {
  Empty,
  ErrorNotice,
  intervalLabel,
  minuteLabel,
  Notice,
  st,
} from './common';
import { useScheduleQuery, type ScheduleContext } from './use-scheduling';

export function ScheduleCalendar({
  ctx,
  personId,
  month,
  onPreview,
}: {
  ctx: ScheduleContext;
  personId: string;
  month: string;
  onPreview: (date: string) => void;
}) {
  const query = useScheduleQuery<ScheduleMonth>(ctx, 'month', {
    personId,
    month,
  });
  const [date, setDate] = useState('');
  const day = query.data?.days.find((d) => d.businessDate === date);
  const firstOffset = (new Date(month + '-01T12:00:00Z').getUTCDay() + 6) % 7;
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{st('calendar')}</h2>
        <Button
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {st('refresh')}
        </Button>
      </div>
      <Notice>{st('calendarHelp')}</Notice>
      <ErrorNotice error={query.error} />
      {query.isFetching ? (
        <p role="status">{st('loading')}</p>
      ) : query.error ? null : !query.data ? (
        <Empty>{st('choosePerson')}</Empty>
      ) : (
        <>
          <p className="text-sm">
            {query.data.personName} · {query.data.timezone} ·{' '}
            {st('calendarVersion')} {query.data.calendarVersion}
          </p>
          <div className="grid grid-cols-7 gap-1 sm:gap-2">
            {[1, 2, 3, 4, 5, 6, 7].map((weekday) => (
              <p key={weekday} className="py-2 text-center text-xs font-medium">
                {st('weekday.' + weekday)}
              </p>
            ))}
            {Array.from({ length: firstOffset }, (_, i) => (
              <div key={'pad-' + i} />
            ))}
            {query.data.days.map((item) => (
              <button
                key={item.businessDate}
                type="button"
                aria-pressed={date === item.businessDate}
                onClick={() => setDate(item.businessDate)}
                className={`min-h-28 space-y-2 rounded-lg border p-2 text-left text-xs sm:p-3 ${date === item.businessDate ? 'border-primary bg-primary/5' : 'bg-card'} ${item.status === 'outside_scope' ? 'text-muted-foreground bg-muted/40' : ''}`}
              >
                <span className="block font-semibold">
                  {Number(item.businessDate.slice(-2))}
                </span>
                <span className="block">
                  {st('monthStatus.' + item.status)}
                </span>
                {item.shiftName && (
                  <span className="block break-words">
                    {item.shiftName} · v{item.shiftRevision}
                  </span>
                )}
                {item.rule && (
                  <span className="hidden sm:block">
                    {st('dayType.' + item.rule.dayType)}
                    <br />
                    {intervalLabel(item.rule.startMinute, item.rule.endMinute)}
                  </span>
                )}
                {item.calendar.personalCalendarDay &&
                item.status !== 'outside_scope' ? (
                  <span className="block">
                    {ht(
                      'classification.' +
                        item.calendar.personalCalendarDay.classification
                    )}
                  </span>
                ) : (
                  item.calendar.holiday && (
                    <span className="block">{st('publicHoliday')}</span>
                  )
                )}
                {!item.calendar.personalCalendarDay &&
                  item.calendar.workingOverride && (
                    <span className="block">{st('workingOverride')}</span>
                  )}
              </button>
            ))}
          </div>
          {day && (
            <article className="bg-card space-y-3 rounded-xl border p-5">
              <h3 className="font-semibold">
                {day.businessDate} · {st('monthStatus.' + day.status)}
              </h3>
              {day.status === 'outside_scope' ? (
                <Notice>{st('outsideScopeHelp')}</Notice>
              ) : (
                <>
                  {day.calendar.personalCalendarDay && (
                    <PersonalDay
                      day={day.calendar.personalCalendarDay}
                      companyId={ctx.companyId}
                    />
                  )}
                  {day.calendar.holidayName && (
                    <p>{day.calendar.holidayName}</p>
                  )}
                  {day.calendar.workingOverride && (
                    <p>{st('workingOverrideHelp')}</p>
                  )}
                  {day.rule && (
                    <>
                      <p>
                        {st('dayType.' + day.rule.dayType)} ·{' '}
                        {intervalLabel(
                          day.rule.startMinute,
                          day.rule.endMinute
                        )}
                      </p>
                      <p className="text-sm">
                        {st('fixedBreaks')}:{' '}
                        {day.rule.breaks.length
                          ? day.rule.breaks
                              .map(
                                (period) =>
                                  minuteLabel(period.startMinute) +
                                  ' – ' +
                                  minuteLabel(period.endMinute)
                              )
                              .join(' / ')
                          : st('none')}
                      </p>
                      <p className="text-muted-foreground text-xs break-all">
                        {st('assignmentId')}: {day.assignmentId} · v
                        {day.assignmentVersion} · {st('shiftId')}: {day.shiftId}{' '}
                        · v{day.shiftRevision}
                      </p>
                    </>
                  )}
                  {day.snapshotId && (
                    <p className="text-muted-foreground text-sm">
                      {st('savedPreviewExists')}
                    </p>
                  )}
                  <Button onClick={() => onPreview(day.businessDate)}>
                    {st('openPreview')}
                  </Button>
                </>
              )}
            </article>
          )}
        </>
      )}
    </section>
  );
}
