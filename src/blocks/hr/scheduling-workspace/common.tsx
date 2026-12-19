import type { ReactNode } from 'react';

import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { t } from '../workspace/helpers';

export {
  Empty,
  ErrorNotice,
  Field,
  Toggle,
  selectClass,
  panelClass,
} from '../leave-workspace/common';
export const st = (key: string) => t('scheduling.' + key);
export const validMonth = (value: string) =>
  /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
export const clock = (minutes: number) =>
  `${String(Math.floor((minutes % 1440) / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
export const minuteLabel = (minutes: number) =>
  `${clock(minutes)}${minutes >= 1440 ? ` (${st('dayOffset')} +${Math.floor(minutes / 1440)})` : ''}`;
export const intervalLabel = (start: number | null, end: number | null) =>
  start === null || end === null
    ? st('noPeriod')
    : `${minuteLabel(start)} – ${minuteLabel(end)}`;

export function Minutes({ value }: { value: number | null }) {
  return (
    <span className="tabular-nums">
      {value === null
        ? st('notCalculated')
        : `${displayNumber(value, intlLocale(getLocale()))} ${st('minutes')}`}
    </span>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="bg-muted text-muted-foreground rounded-lg p-4 text-sm leading-6">
      {children}
    </p>
  );
}
export function Pager({
  page,
  pageSize,
  total,
  busy,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  busy?: boolean;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span>
        {st('total')}: {total} · {page}/{pages}
      </span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={busy || page <= 1}
          onClick={() => onPage(page - 1)}
        >
          {st('previous')}
        </Button>
        <Button
          variant="outline"
          disabled={busy || page >= pages}
          onClick={() => onPage(page + 1)}
        >
          {st('next')}
        </Button>
        {page > pages && (
          <Button variant="outline" onClick={() => onPage(pages)}>
            {st('lastPage')}
          </Button>
        )}
      </div>
    </div>
  );
}
