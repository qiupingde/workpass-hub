import { useState } from 'react';

import type {
  SchedulePage,
  ScheduleShiftVersion,
} from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';

import { Empty, ErrorNotice, Pager, st } from './common';
import { useScheduleQuery, type ScheduleContext } from './use-scheduling';

export function ShiftPicker({
  ctx,
  value,
  onChange,
}: {
  ctx: ScheduleContext;
  value: ScheduleShiftVersion | null;
  onChange: (value: ScheduleShiftVersion) => void;
}) {
  const [page, setPage] = useState(1);
  const query = useScheduleQuery<SchedulePage<ScheduleShiftVersion>>(
    ctx,
    'shifts',
    { status: 'published', page: String(page), pageSize: '10' }
  );
  return (
    <fieldset className="space-y-3 rounded-lg border p-4">
      <legend className="px-2 font-medium">{st('chooseVersion')}</legend>
      {value && (
        <p className="text-sm">
          {st('selected')}: {value.definition.name} · {value.definition.code} ·
          v{value.revision}
        </p>
      )}
      <ErrorNotice error={query.error} />
      {query.isFetching ? (
        <p role="status">{st('loading')}</p>
      ) : query.error ? (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {st('refresh')}
        </Button>
      ) : (
        <>
          <div className="grid gap-2 md:grid-cols-2">
            {query.data?.items.map((record) => (
              <Button
                key={record.id}
                variant={value?.id === record.id ? 'default' : 'outline'}
                disabled={!record.definition.enabled}
                className="h-auto justify-start p-3 text-left whitespace-normal"
                aria-pressed={value?.id === record.id}
                onClick={() => onChange(record)}
              >
                <span>
                  {record.definition.name} · {record.definition.code} · v
                  {record.revision}
                  {record.isCurrent ? ' · ' + st('current') : ''}
                  <span className="mt-1 block text-xs">
                    {record.definition.validFrom} –{' '}
                    {record.definition.validUntil || st('noEnd')}
                    {!record.definition.enabled ? ' · ' + st('disabled') : ''}
                  </span>
                </span>
              </Button>
            ))}
          </div>
          {!query.data?.items.length && <Empty>{st('noPublished')}</Empty>}
          <Pager
            page={page}
            pageSize={10}
            total={query.data?.total ?? 0}
            onPage={setPage}
          />
        </>
      )}
    </fieldset>
  );
}
