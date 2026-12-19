import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';

import { intlLocale } from '@/config/locale';
import { displayDateTimeFormat } from '@/lib/display-intl';
import { hrCalendarDate } from '@/lib/hr-date-display';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { Empty, ErrorNotice } from '../leave-workspace/common';
import { t } from '../workspace/helpers';

export {
  Empty,
  ErrorNotice,
  Field,
  Toggle,
  selectClass,
  panelClass,
} from '../leave-workspace/common';
export { Notice } from '../scheduling-workspace/common';
export { localDateTime, fromLocalDateTime } from './time';
export const at = (key: string) => t('attendance.' + key);
export const attendanceDate = (value: string | null | undefined) =>
  hrCalendarDate(value, getLocale(), at('unknown'));
export const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
export const validMonth = (value: string) =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export const timestamp = (
  value: number | null | undefined,
  timezone: string
) =>
  value == null
    ? at('unknown')
    : displayDateTimeFormat(intlLocale(getLocale()), {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).format(new Date(value));
export function QueryBody<T>({
  query,
  children,
}: {
  query: UseQueryResult<T, Error>;
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <p role="status">{at('loading')}</p>;
  if (query.error)
    return (
      <div className="space-y-3">
        <ErrorNotice error={query.error} />
        <Button variant="outline" onClick={() => void query.refetch()}>
          {at('refresh')}
        </Button>
      </div>
    );
  if (query.data === undefined) return <Empty>{at('empty')}</Empty>;
  return (
    <>
      {query.isFetching && <p role="status">{at('loading')}</p>}
      <div hidden={query.isFetching}>{children(query.data)}</div>
    </>
  );
}
export function Codes({ codes }: { codes: string[] }) {
  return codes.length ? (
    <ul className="space-y-1 text-sm">
      {[...new Set(codes)].map((code) => {
        const label = at(
          code === 'source_changed' ? 'sourceChanged' : 'reason.' + code
        );
        return (
          <li key={code}>
            {label.startsWith('hr.attendance.') ? at('unknownReason') : label}
          </li>
        );
      })}
    </ul>
  ) : (
    <span className="text-muted-foreground text-sm">{at('noIssues')}</span>
  );
}
export function Summary({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mt-1 font-medium break-words">
            {value ?? at('unknown')}
          </dd>
        </div>
      ))}
    </dl>
  );
}
