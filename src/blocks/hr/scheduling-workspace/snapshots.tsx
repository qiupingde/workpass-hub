import { useState } from 'react';

import type { SchedulePage, ScheduleSnapshot } from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';

import { Empty, ErrorNotice, Notice, Pager, st } from './common';
import { PreviewResult } from './preview-result';
import { useScheduleQuery, type ScheduleContext } from './use-scheduling';

export function Snapshots({
  ctx,
  personId,
  month,
}: {
  ctx: ScheduleContext;
  personId: string;
  month: string;
}) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState('');
  const query = useScheduleQuery<SchedulePage<ScheduleSnapshot>>(
    ctx,
    'snapshots',
    { personId, month, page: String(page), pageSize: '10' }
  );
  const record = query.data?.items.find((item) => item.id === selected);
  return (
    <section className="space-y-4">
      <Notice>{st('snapshotHelp')}</Notice>
      <Button
        variant="outline"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {st('refresh')}
      </Button>
      <ErrorNotice error={query.error} />
      {query.isFetching ? (
        <p role="status">{st('loading')}</p>
      ) : query.error ? null : (
        <>
          {!query.data?.items.length && <Empty>{st('noSnapshots')}</Empty>}
          <div className="grid gap-3 md:grid-cols-2">
            {query.data?.items.map((row) => (
              <article key={row.id} className="space-y-3 rounded-lg border p-4">
                <h3 className="font-medium">
                  {row.personName} · {row.businessDate}
                </h3>
                <p className="text-muted-foreground text-xs break-all">
                  {row.id}
                </p>
                <p className="text-sm">
                  {st('status.preview')} · {row.preview.shift?.definition.name}{' '}
                  · v{row.preview.source.shiftRevision}
                </p>
                <Button variant="outline" onClick={() => setSelected(row.id)}>
                  {st('details')}
                </Button>
              </article>
            ))}
          </div>
          <Pager
            page={page}
            pageSize={10}
            total={query.data?.total ?? 0}
            onPage={(p) => {
              setPage(p);
              setSelected('');
            }}
          />
          {record && (
            <article className="space-y-4 rounded-xl border p-5">
              <Notice>{st('immutableSnapshot')}</Notice>
              <PreviewResult
                result={record.preview}
                companyId={ctx.companyId}
                readOnly
              />
            </article>
          )}
        </>
      )}
    </section>
  );
}
