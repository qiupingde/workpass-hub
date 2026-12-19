import { useState } from 'react';

import type { AttendancePage, AttendanceSite } from '@/config/hr/attendance';
import { Button } from '@/components/ui/button';

import { at, Field, QueryBody, selectClass } from './common';
import { useAttendanceQuery, type AttendanceContext } from './use-attendance';

export function SitePicker({
  ctx,
  date,
  personId,
  value,
  onChange,
  disabled,
}: {
  ctx: AttendanceContext;
  date: string;
  personId?: string;
  value: string;
  onChange: (site: AttendanceSite) => void;
  disabled?: boolean;
}) {
  const [page, setPage] = useState(1);
  const query = useAttendanceQuery<AttendancePage<AttendanceSite>>(
    ctx,
    'sites',
    {
      businessDate: date,
      ...(personId ? { personId } : {}),
      page: String(page),
      pageSize: '20',
    }
  );
  const selected = useAttendanceQuery<AttendancePage<AttendanceSite>>(
    ctx,
    'sites',
    { businessDate: date, ...(personId ? { personId } : {}), id: value },
    !!value
  );
  return (
    <QueryBody query={query}>
      {(data) => (
        <div className="space-y-2">
          <Field label={at('site')}>
            <select
              className={selectClass}
              disabled={disabled}
              value={value}
              onChange={(e) => {
                const site = data.items.find((x) => x.id === e.target.value);
                if (site) onChange(site);
              }}
            >
              <option value="">{at('chooseSite')}</option>
              {value && !data.items.some((x) => x.id === value) && (
                <option value={value}>
                  {selected.data?.items[0]?.name || value}
                </option>
              )}
              {data.items.map((site) => (
                <option value={site.id} key={site.id}>
                  {site.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="flex items-center gap-3 text-sm">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {at('previous')}
            </Button>
            <span>
              {page} / {Math.max(1, Math.ceil(data.total / 20))}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || page * 20 >= data.total}
              onClick={() => setPage(page + 1)}
            >
              {at('next')}
            </Button>
            {page > Math.max(1, Math.ceil(data.total / 20)) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.max(1, Math.ceil(data.total / 20)))}
              >
                {at('lastPage')}
              </Button>
            )}
          </div>
        </div>
      )}
    </QueryBody>
  );
}
