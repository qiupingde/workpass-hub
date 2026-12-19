import { useState } from 'react';

import type {
  WorkQuantityPage,
  WorkQuantityPerson,
} from '@/config/hr/work-quantities';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Empty, Field, Pager, qt, QueryBody } from './common';
import { useQuantityQuery, type QuantityContext } from './use-quantities';

export function PersonPicker({
  ctx,
  value,
  onChange,
}: {
  ctx: QuantityContext;
  value: WorkQuantityPerson | null;
  onChange: (v: WorkQuantityPerson | null) => void;
}) {
  const [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [open, setOpen] = useState(!value);
  const q = useQuantityQuery<WorkQuantityPage<WorkQuantityPerson>>(
    ctx,
    'people',
    { page: String(page), pageSize: '20', search },
    open
  );
  return (
    <div className="space-y-3">
      <p>
        {qt('person')}:{' '}
        {value ? `${value.name} · ${value.personCode}` : qt('choose')}
      </p>
      <Button
        type="button"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
      >
        {qt(open ? 'closePicker' : 'choosePerson')}
      </Button>
      {open && (
        <div className="space-y-3 rounded-lg border p-3">
          <Field label={qt('searchPerson')}>
            <Input
              value={search}
              maxLength={100}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </Field>
          <QueryBody query={q}>
            {(data) => (
              <>
                {!data.items.length && <Empty>{qt('empty')}</Empty>}
                <div className="grid gap-2 sm:grid-cols-2">
                  {data.items.map((p) => (
                    <Button
                      type="button"
                      key={p.id}
                      variant={value?.id === p.id ? 'default' : 'outline'}
                      onClick={() => {
                        onChange(p);
                        setOpen(false);
                      }}
                    >
                      {p.name} · {p.personCode}
                    </Button>
                  ))}
                </div>
                <Pager
                  page={page}
                  pageSize={20}
                  total={data.total}
                  onPage={setPage}
                />
              </>
            )}
          </QueryBody>
        </div>
      )}
    </div>
  );
}
