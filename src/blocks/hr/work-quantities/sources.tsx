import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { AttendanceCalculation } from '@/config/hr/attendance';
import type {
  WorkQuantityPage,
  WorkQuantitySourceReference,
} from '@/config/hr/work-quantities';
import { apiGet } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import type { TimeDetail } from '../conflicts/common';
import { SourceSummary } from '../roster/source-summary';
import { Minutes, st } from '../scheduling-workspace/common';
import {
  Empty,
  Id,
  Label,
  Notice,
  Pager,
  qt,
  QueryBody,
  Summary,
} from './common';
import { useQuantityQuery, type QuantityContext } from './use-quantities';

function ExactSource({
  ctx,
  source,
}: {
  ctx: QuantityContext;
  source: WorkQuantitySourceReference;
}) {
  const q = useQuery({
    queryKey: [
      'quantity-exact-source',
      ctx.userId,
      ctx.companyId,
      source.type,
      source.id,
    ],
    queryFn: async ({ signal }) => {
      if (source.type === 'timesheet') {
        const data = await apiGet<{ items: TimeDetail[] }>(
          '/api/hr/mobile/timesheets?' +
            new URLSearchParams({
              companyId: ctx.companyId,
              id: source.id,
              page: '1',
              pageSize: '1',
            }),
          { signal }
        );
        return {
          type: 'timesheet' as const,
          value: data.items.find((r) => r.id === source.id) ?? null,
        };
      }
      return {
        type: 'calculation' as const,
        value: await apiGet<AttendanceCalculation>(
          '/api/hr/attendance?' +
            new URLSearchParams({
              companyId: ctx.companyId,
              view: 'calculation',
              id: source.id,
            }),
          { signal }
        ),
      };
    },
    enabled: source.canOpen,
    gcTime: 0,
    retry: false,
  });
  return (
    <QueryBody query={q}>
      {(data) =>
        !data.value ? (
          <Empty>{qt('recordUnavailable')}</Empty>
        ) : (
          <article className="space-y-4 rounded-xl border p-5">
            <Notice>{qt('sourceReadOnly')}</Notice>
            <Id>{source.id}</Id>
            {data.type === 'timesheet' ? (
              <Summary
                rows={[
                  [qt('person'), data.value.personName],
                  [qt('site'), data.value.siteName],
                  [qt('date'), data.value.date],
                  [qt('status'), qt('timeStatus.' + data.value.status)],
                  [
                    qt('period'),
                    `${data.value.startTime ?? '—'} – ${data.value.endTime ?? '—'}`,
                  ],
                  [
                    qt('normalMinutes'),
                    <Minutes value={data.value.normalMinutes} />,
                  ],
                  [
                    qt('overtimeMinutes'),
                    <Minutes value={data.value.otMinutes} />,
                  ],
                  [
                    qt('breakMinutes'),
                    <Minutes value={data.value.breakMinutes} />,
                  ],
                ]}
              />
            ) : (
              <>
                <Summary
                  rows={[
                    [qt('person'), data.value.personName],
                    [qt('businessDate'), data.value.businessDate],
                    [
                      qt('sourceCurrentLabel'),
                      qt(
                        data.value.sourceCurrent === true
                          ? 'current'
                          : data.value.sourceCurrent === false
                            ? 'changed'
                            : 'unchecked'
                      ),
                    ],
                    [qt('rawEventCount'), data.value.eventIds.length],
                    [
                      qt('netObservedMinutes'),
                      data.value.netObservedMinutes ?? qt('unavailable'),
                    ],
                  ]}
                />
                {data.value.source.scheduleSource && (
                  <SourceSummary source={data.value.source.scheduleSource} />
                )}
                {data.value.buckets && (
                  <dl className="grid gap-3 sm:grid-cols-3">
                    {Object.entries(data.value.buckets).map(([key, value]) => (
                      <div key={key}>
                        <dt>{st('bucket.' + key)}</dt>
                        <dd>
                          <Minutes value={value} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </>
            )}
          </article>
        )
      }
    </QueryBody>
  );
}
export function SourceRows({
  ctx,
  items,
}: {
  ctx: QuantityContext;
  items: WorkQuantitySourceReference[];
}) {
  const [selected, setSelected] = useState<WorkQuantitySourceReference | null>(
    null
  );
  return (
    <div className="space-y-4">
      {!items.length && <Empty>{qt('noSources')}</Empty>}
      <div className="grid gap-3 md:grid-cols-2">
        {items.map((r) => (
          <article
            key={r.type + r.id}
            className="space-y-2 rounded-lg border p-3"
          >
            <p>
              <Label group="sourceType" value={r.type} /> · {r.date}
            </p>
            <Id>{r.id}</Id>
            <div>
              {r.canOpen ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelected(r)}
                >
                  {qt('openExact')}
                </Button>
              ) : (
                <Notice>{qt('contactHR')}</Notice>
              )}
            </div>
          </article>
        ))}
      </div>
      {selected && (
        <>
          <Button variant="outline" onClick={() => setSelected(null)}>
            {qt('close')}
          </Button>
          <ExactSource
            key={selected.type + selected.id}
            ctx={ctx}
            source={selected}
          />
        </>
      )}
    </div>
  );
}
export function StatementSources({
  ctx,
  id,
}: {
  ctx: QuantityContext;
  id: string;
}) {
  const [page, setPage] = useState(1);
  const q = useQuantityQuery<WorkQuantityPage<WorkQuantitySourceReference>>(
    ctx,
    'sources',
    { statementId: id, page: String(page), pageSize: '20' }
  );
  return (
    <QueryBody query={q}>
      {(data) => (
        <>
          <SourceRows key={page} ctx={ctx} items={data.items} />
          <Pager
            page={page}
            pageSize={20}
            total={data.total}
            onPage={setPage}
          />
        </>
      )}
    </QueryBody>
  );
}
