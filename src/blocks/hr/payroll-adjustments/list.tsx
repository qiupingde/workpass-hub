import { useState } from 'react';

import type { PayrollAdjustmentScope } from '@/config/hr/payroll-adjustments';
import { Button } from '@/components/ui/button';

import {
  at,
  Effect,
  Empty,
  Entry,
  Pager,
  QueryBody,
  Select,
  timestamp,
} from './common';
import { useAdjustmentQuery, type AdjustmentContext } from './use-adjustments';

export function AdjustmentList({
  ctx,
  scope,
  open,
}: {
  ctx: AdjustmentContext;
  scope: PayrollAdjustmentScope;
  open: (id: string) => void;
}) {
  const [postingMonth, setPostingMonth] = useState(''),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1);
  const q = useAdjustmentQuery(ctx, 'cases', {
    scope,
    ...(postingMonth ? { postingMonth } : {}),
    ...(status ? { status } : {}),
    page: String(page),
    pageSize: '20',
  });
  return (
    <section className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Entry
          label="postingMonth"
          type="month"
          value={postingMonth}
          onChange={(value) => {
            setPostingMonth(value);
            setPage(1);
          }}
        />
        <Select
          label="status"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        >
          <option value="">{at('all')}</option>
          {(scope === 'mine'
            ? ['approved']
            : ['draft', 'approved', 'cancelled']
          ).map((status) => (
            <option key={status} value={status}>
              {at('status.' + status)}
            </option>
          ))}
        </Select>
      </div>
      <QueryBody query={q}>
        {(data) => (
          <>
            {data.items.map((item) => (
              <article key={item.id} className="space-y-3 rounded border p-4">
                <header className="flex flex-wrap justify-between gap-2">
                  <strong>{item.person.name}</strong>
                  <Effect {...item.effect} />
                </header>
                <p>
                  {item.startOn} – {item.endOn} ({item.timezone}) ·{' '}
                  {at('postingMonth')}: {item.postingMonth}
                </p>
                <p>
                  {at('scheduledPayOn')}: {item.scheduledPayOn}
                </p>
                <p>
                  {at('status.' + item.status)} ·{' '}
                  {at('status.' + (item.publication?.status ?? 'unpublished'))}
                </p>
                {item.publication && (
                  <p>
                    {at('publishedAt')}:{' '}
                    {timestamp(item.publication.publishedAt)}
                  </p>
                )}
                <Button variant="outline" onClick={() => open(item.id)}>
                  {at('open')}
                </Button>
              </article>
            ))}
            {!data.items.length && <Empty>{at('emptyCases')}</Empty>}
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
