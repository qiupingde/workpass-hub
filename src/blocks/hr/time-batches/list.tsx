import { useState } from 'react';

import type { TimeBatchPage, TimeBatchSummary } from '@/config/hr/time-batches';
import { Button } from '@/components/ui/button';

import {
  bt,
  Empty,
  Field,
  Paging,
  panelClass,
  QueryBody,
  selectClass,
  Status,
} from './common';
import { useBatchQuery, type BatchContext } from './use-batches';

export function BatchList({
  ctx,
  onOpen,
}: {
  ctx: BatchContext;
  onOpen: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const query = useBatchQuery<TimeBatchPage<TimeBatchSummary>>(ctx, 'batches', {
    page: String(page),
    pageSize: '20',
    ...(status ? { status } : {}),
  });
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-xl font-semibold">{bt('savedBatches')}</h2>
        <Field label={bt('statusFilter')}>
          <select
            className={selectClass}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{bt('allStatuses')}</option>
            {['active', 'cancelled'].map((value) => (
              <option key={value} value={value}>
                {bt('status.' + value)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length ? (
              <Empty>{bt('noBatches')}</Empty>
            ) : (
              <div className="space-y-3">
                {data.items.map((batch) => (
                  <article
                    className="flex flex-wrap items-center justify-between gap-4 rounded-lg border p-4"
                    key={batch.id}
                  >
                    <div className="space-y-2">
                      <h3 className="font-semibold">
                        {batch.siteName} · {batch.date}
                      </h3>
                      <Status value={batch.status} />
                      <p className="text-muted-foreground text-sm">
                        {bt('selected')} {batch.selectedCount} ·{' '}
                        {bt('savedTimesheets')} {batch.savedCount} ·{' '}
                        {bt('submittedTimesheets')} {batch.submittedCount} ·{' '}
                        {bt('errors')} {batch.errorCount}
                      </p>
                      <p className="text-muted-foreground text-xs break-all">
                        {batch.id}
                      </p>
                    </div>
                    <Button variant="outline" onClick={() => onOpen(batch.id)}>
                      {bt('resume')}
                    </Button>
                  </article>
                ))}
              </div>
            )}
            <Paging
              page={page}
              total={data.total}
              pageSize={20}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
