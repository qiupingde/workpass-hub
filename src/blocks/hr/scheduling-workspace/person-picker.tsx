import { useState } from 'react';

import type { SchedulePage, SchedulePerson } from '@/config/hr/scheduling';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Empty, ErrorNotice, Field, Pager, st } from './common';
import { useScheduleQuery, type ScheduleContext } from './use-scheduling';

export function PersonPicker({
  ctx,
  month,
  value,
  onChange,
}: {
  ctx: ScheduleContext;
  month: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useScheduleQuery<SchedulePage<SchedulePerson>>(ctx, 'people', {
    month,
    search,
    page: String(page),
    pageSize: '10',
  });
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <Field label={st('personSearch')}>
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </Field>
      <ErrorNotice error={query.error} />
      {query.isFetching ? (
        <p role="status">{st('loading')}</p>
      ) : query.error ? (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {st('refresh')}
        </Button>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {query.data?.items.map((person) => (
              <Button
                key={person.id}
                variant={value === person.id ? 'default' : 'outline'}
                aria-pressed={value === person.id}
                onClick={() => onChange(person.id)}
              >
                {person.name} · {person.personCode}
              </Button>
            ))}
          </div>
          {!query.data?.items.length && <Empty>{st('noPeople')}</Empty>}
          <Pager
            page={page}
            pageSize={10}
            total={query.data?.total ?? 0}
            onPage={setPage}
          />
        </>
      )}
    </section>
  );
}
