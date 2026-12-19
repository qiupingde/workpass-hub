import type {
  ScheduleMinuteBuckets,
  SchedulePreview,
} from '@/config/hr/scheduling';

import { ScheduleDaySources } from '../holiday-observances/day-explanation';
import { Minutes, Notice, st } from './common';

const codes = new Set([
  'missing_observations',
  'no_assignment',
  'assignment_conflict',
  'outside_scope',
  'shift_not_effective',
  'calendar_unconfigured',
  'approved_leave_overlap',
  'unconfirmed_early_overtime',
  'unconfirmed_late_overtime',
  'max_work_exceeded',
  'worked_through_fixed_break',
  'missing_calendar_day',
  'no_work_observations',
  'planned_minutes',
  'observed_union',
  'break_union',
  'actual_breaks_replace_fixed',
  'leave_deduction',
  'holiday_suspension',
  'calendar_day_split',
  'early_minimum',
  'late_minimum',
  'rest_minimum',
  'holiday_minimum',
  'early_rounding',
  'late_rounding',
  'rest_rounding',
  'holiday_rounding',
  'grace_anomaly_only',
]);
const explanation = (code: string) =>
  st(codes.has(code) ? 'explanation.' + code : 'unknownExplanation');
const bucketKeys: (keyof ScheduleMinuteBuckets)[] = [
  'normalMinutes',
  'earlyOvertimeMinutes',
  'lateOvertimeMinutes',
  'restDayMinutes',
  'publicHolidayMinutes',
  'nonWorkingDayMinutes',
  'unconfirmedEarlyMinutes',
  'unconfirmedLateMinutes',
  'breakMinutes',
  'leaveOverlapMinutes',
  'lateArrivalMinutes',
  'earlyDepartureMinutes',
];
export function PreviewResult({
  result,
  readOnly = false,
  companyId,
}: {
  result: SchedulePreview;
  readOnly?: boolean;
  companyId?: string;
}) {
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">
          {result.personName} · {result.businessDate}
        </h3>
        <span className="rounded-md border px-3 py-1 text-sm">
          {st(
            readOnly ? 'savedResultReadOnly' : 'previewStatus.' + result.status
          )}
        </span>
      </div>
      <Notice>
        {st('simulationHelp')} {st('localClockHelp')}
      </Notice>
      <ScheduleDaySources
        days={result.calendar}
        companyId={companyId}
        saved={readOnly}
      />
      <p className="text-sm">
        {result.timezone} · {st('calendarVersion')}{' '}
        {result.source.calendarVersion}
        {result.shift &&
          ` · ${result.shift.definition.name} v${result.source.shiftRevision}`}
      </p>
      {result.blockers.length > 0 && (
        <div
          role="alert"
          className="text-destructive space-y-2 rounded-lg border p-4"
        >
          <strong>{st('blocked')}</strong>
          <ul className="list-inside list-disc">
            {result.blockers.map((code, i) => (
              <li key={code + i}>{explanation(code)}</li>
            ))}
          </ul>
        </div>
      )}
      {result.warnings.length > 0 && (
        <div className="space-y-2 rounded-lg border p-4">
          <strong>{st('warnings')}</strong>
          <ul className="list-inside list-disc text-sm">
            {result.warnings.map((code, i) => (
              <li key={code + i}>{explanation(code)}</li>
            ))}
          </ul>
        </div>
      )}
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(
          [
            'plannedMinutes',
            'expectedMinutes',
            'observedMinutes',
            'netObservedMinutes',
            'roundingDeltaMinutes',
          ] as const
        ).map((key) => (
          <div key={key} className="bg-muted/40 space-y-2 rounded-lg p-4">
            <dt className="text-muted-foreground text-sm">{st(key)}</dt>
            <dd className="text-lg font-semibold">
              <Minutes value={result[key]} />
            </dd>
          </div>
        ))}
      </dl>
      <Notice>{st('bucketHelp')}</Notice>
      {result.rawBuckets && result.buckets && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="pb-3 text-left font-medium">
              {st('bucketComparison')}
            </caption>
            <thead>
              <tr className="border-b text-left">
                <th className="p-2">{st('bucket')}</th>
                <th className="p-2">{st('rawMinutes')}</th>
                <th className="p-2">{st('roundedMinutes')}</th>
              </tr>
            </thead>
            <tbody>
              {bucketKeys.map((key) => (
                <tr key={key} className="border-b">
                  <th className="p-2 text-left font-normal">
                    {st('bucket.' + key)}
                  </th>
                  <td className="p-2">
                    <Minutes value={result.rawBuckets![key]} />
                  </td>
                  <td className="p-2">
                    <Minutes value={result.buckets![key]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section className="space-y-3">
        <h4 className="font-semibold">{st('trace')}</h4>
        <ol className="space-y-2">
          {result.trace.map((trace, index) => (
            <li key={index} className="bg-muted/40 rounded-lg p-3 text-sm">
              <span className="font-medium">
                {index + 1}. {explanation(trace.code)}
              </span>
              {trace.date && <span> · {trace.date}</span>}
              {trace.minutes !== undefined && (
                <span>
                  {' '}
                  · <Minutes value={trace.minutes} />
                </span>
              )}
              {trace.detail && (
                <p className="text-muted-foreground mt-1">{trace.detail}</p>
              )}
            </li>
          ))}
        </ol>
      </section>
      {result.source.approvedLeave.length > 0 && (
        <p className="text-muted-foreground text-sm">
          {st('approvedLeaveSource')}: {result.source.approvedLeave.length}
        </p>
      )}
    </section>
  );
}
