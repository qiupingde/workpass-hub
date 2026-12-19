import { useState } from 'react';

import type {
  PayrollSettlementPage,
  PayrollSettlementPerson,
} from '@/config/hr/payroll-settlement';
import { Button } from '@/components/ui/button';

import { Empty, Entry, Pager, pt, QueryBody } from './common';
import { usePayrollQuery, type PayrollContext } from './use-payroll';

export function PersonPicker({
  ctx,
  value,
  onChange,
}: {
  ctx: PayrollContext;
  value: { id: string; name: string } | null;
  onChange: (v: { id: string; name: string }) => void;
}) {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const q = usePayrollQuery<PayrollSettlementPage<PayrollSettlementPerson>>(
    ctx,
    'people',
    { search, page: String(page), pageSize: '20' }
  );
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <Entry
        label="searchPerson"
        value={search}
        onChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
      />
      {value && (
        <p>
          {pt('selectedPerson')}: {value.name}
        </p>
      )}
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {d.items.map((x) => (
                <Button
                  key={x.id}
                  type="button"
                  variant={value?.id === x.id ? 'secondary' : 'outline'}
                  onClick={() => onChange(x)}
                >
                  {x.name} · {x.personCode}
                </Button>
              ))}
            </div>
            {!d.items.length && <Empty>{pt('empty')}</Empty>}
            <Pager
              page={page}
              total={d.total}
              pageSize={d.pageSize}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
