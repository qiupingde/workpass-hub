import { useState } from 'react';

import type { PayrollAdjustmentOriginal } from '@/config/hr/payroll-adjustments';
import { Button } from '@/components/ui/button';

import { at, Empty, Entry, Pager, QueryBody } from './common';
import { OriginalSummary } from './results';
import { useAdjustmentQuery, type AdjustmentContext } from './use-adjustments';

export function OriginalPicker({
  ctx,
  select,
}: {
  ctx: AdjustmentContext;
  select: (value: PayrollAdjustmentOriginal) => void;
}) {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const q = useAdjustmentQuery(ctx, 'originals', {
    search,
    page: String(page),
    pageSize: '20',
  });
  return (
    <section className="space-y-4">
      <h3 className="font-semibold">{at('selectOriginal')}</h3>
      <Entry
        label="searchPerson"
        maxLength={100}
        value={search}
        onChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
      />
      <QueryBody query={q}>
        {(data) => (
          <>
            {data.items.map((item) => (
              <div className="space-y-2" key={item.id}>
                <OriginalSummary value={item} />
                <Button
                  disabled={!item.canRevalue}
                  onClick={() => select(item)}
                >
                  {at('selectOriginal')}
                </Button>
              </div>
            ))}
            {!data.items.length && <Empty>{at('emptyOriginals')}</Empty>}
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
