import { Link } from '@/core/i18n/navigation';
import type {
  LeaveDayExplanation,
  PersonalCalendarDay,
} from '@/config/hr/holiday-observances';
import type { ScheduleCalendarDay } from '@/config/hr/scheduling';
import { buttonVariants } from '@/components/ui/button';

import { ht, Issues, Notice } from './common';

export function PersonalDay({
  day,
  companyId,
  compact = false,
}: {
  day: PersonalCalendarDay;
  companyId?: string;
  compact?: boolean;
}) {
  return (
    <div className="space-y-2">
      <p>
        {!compact && day.date + ' · '}
        {ht(
          'classification.' +
            (day.holiday === null || day.workingOverride === null
              ? 'conflict'
              : day.classification)
        )}
      </p>
      <Issues codes={day.reasonCodes} />
      {day.sources.map((s, i) => (
        <div
          key={s.observanceId || s.occurrenceId || s.originalOn + ':' + i}
          className="space-y-1 text-sm"
        >
          <p>
            {ht('source.' + s.kind)} · {s.originalOn}
            {s.observedOn !== s.originalOn ? ' → ' + s.observedOn : ''}
          </p>
          {companyId &&
            s.kind === 'personal_observance' &&
            s.canOpenRecord &&
            s.observanceId && (
              <Link
                className={buttonVariants({ variant: 'link', size: 'sm' })}
                href={
                  '/hr-holiday-observances?' +
                  new URLSearchParams({ companyId, id: s.observanceId })
                }
              >
                {ht('openSource')}
              </Link>
            )}
        </div>
      ))}
    </div>
  );
}

/** Saved projections only. Never request today's calendar to fill absent historical data. */
export function ScheduleDaySources({
  days,
  companyId,
  saved = false,
}: {
  days: ScheduleCalendarDay[] | undefined;
  companyId?: string;
  saved?: boolean;
}) {
  if (!days?.length)
    return <Notice>{ht(saved ? 'oldHistoryMissing' : 'unknown')}</Notice>;
  return (
    <section className="space-y-3">
      <h4 className="font-semibold">
        {ht(saved ? 'savedDays' : 'dayClassification')}
      </h4>
      {days.map((d) =>
        d.personalCalendarDay ? (
          <PersonalDay
            key={d.date}
            day={d.personalCalendarDay}
            companyId={companyId}
          />
        ) : saved ? (
          <p key={d.date}>
            {d.date} · {ht('oldHistoryMissing')}
          </p>
        ) : (
          <p key={d.date}>
            {d.date} ·{' '}
            {ht(
              'classification.' +
                (typeof d.holiday !== 'boolean' ||
                typeof d.workingOverride !== 'boolean'
                  ? 'conflict'
                  : d.workingOverride
                    ? 'working_override'
                    : d.holiday
                      ? 'public_holiday'
                      : 'ordinary')
            )}
            {d.holidayName ? ' · ' + d.holidayName : ''}
          </p>
        )
      )}
    </section>
  );
}
export function LeaveDayExplanations({
  days,
  companyId,
  saved = false,
}: {
  days: LeaveDayExplanation[] | undefined;
  companyId: string;
  saved?: boolean;
}) {
  if (!days) return saved ? <Notice>{ht('oldHistoryMissing')}</Notice> : null;
  return (
    <section className="space-y-3">
      <h4 className="font-semibold">{ht(saved ? 'savedDays' : 'leaveDays')}</h4>
      <p className="text-muted-foreground text-sm">
        {ht('dayExplanationHelp')}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {days.map((d) => (
          <article key={d.date} className="space-y-2 rounded-lg border p-3">
            <PersonalDay day={d.calendar} companyId={companyId} />
            <p className="font-medium">{ht('charge.' + d.chargeStatus)}</p>
            <Issues codes={d.reasonCodes} />
          </article>
        ))}
      </div>
    </section>
  );
}
