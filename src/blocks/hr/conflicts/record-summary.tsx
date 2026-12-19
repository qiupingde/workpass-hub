import type { LeaveAttendanceConflictRecord } from '@/config/hr/leave-management';

import { t } from '../workspace/helpers';
import { ct, minuteTime } from './common';

export function ConflictSummary({
  record,
}: {
  record: LeaveAttendanceConflictRecord;
}) {
  return (
    <div className="min-w-0 space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{record.personName}</strong>
        <span className="rounded-full border px-2 py-0.5">
          {t(
            (record.recordType === 'leave' ? 'leave.status.' : 'status.') +
              record.status
          )}
        </span>
      </div>
      <p>
        {ct(record.recordType)} · {record.startOn}
        {record.endOn !== record.startOn && <> → {record.endOn}</>}
      </p>
      <p className="text-muted-foreground break-all">
        {ct('recordId')}: {record.id}
      </p>
      <ul className="space-y-1" aria-label={ct('interval')}>
        {record.intervals.map((interval, index) => (
          <li key={interval.date + ':' + index}>
            {interval.date} ·{' '}
            {interval.startMinute === null || interval.endMinute === null
              ? ct('unknownInterval')
              : `${minuteTime(interval.startMinute)} – ${minuteTime(interval.endMinute)}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
