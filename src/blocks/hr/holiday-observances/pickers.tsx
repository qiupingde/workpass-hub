import { useState } from 'react';

import type {
  HolidayOccurrenceReference,
  HolidayPage,
} from '@/config/hr/holiday-observances';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { Empty, Entry, ht, Issues, Pager, QueryBody } from './common';
import { useHolidayQuery, type HolidayContext } from './use-holidays';
import { currentHolidayMonth, monthRange } from './validation';

export function HolidayPersonPicker({
  ctx,
  value,
  name,
  onChange,
}: {
  ctx: HolidayContext;
  value: string;
  name?: string;
  onChange: (id: string, name: string) => void;
}) {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const q = useHolidayQuery<HolidayPage<{ id: string; name: string }>>(
    ctx,
    'people',
    { search, page: String(page), pageSize: '20' }
  );
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3>{ht('person')}</h3>
      {value && (
        <p>
          {ht('selected')}: {name || ht('selectedPerson')}
        </p>
      )}
      <Input
        aria-label={ht('searchPeople')}
        placeholder={ht('searchPeople')}
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(1);
        }}
        maxLength={100}
      />
      <QueryBody query={q}>
        {(d) => (
          <>
            {!d.items.length && <Empty>{ht('noResults')}</Empty>}
            <div className="grid gap-2 sm:grid-cols-2">
              {d.items.map((p) => (
                <Button
                  type="button"
                  variant={p.id === value ? 'secondary' : 'outline'}
                  key={p.id}
                  aria-pressed={p.id === value}
                  onClick={() => onChange(p.id, p.name)}
                >
                  {p.name}
                </Button>
              ))}
            </div>
            <Pager
              page={d.page}
              pageSize={d.pageSize}
              total={d.total}
              onPage={setPage}
              busy={q.isFetching}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function OccurrencePicker({
  ctx,
  value,
  onChange,
}: {
  ctx: HolidayContext;
  value: HolidayOccurrenceReference | null;
  onChange: (v: HolidayOccurrenceReference) => void;
}) {
  const [month, setMonth] = useState(
      () => value?.originalOn.slice(0, 7) || currentHolidayMonth()
    ),
    [page, setPage] = useState(1);
  const range = monthRange(month);
  const q = useHolidayQuery<HolidayPage<HolidayOccurrenceReference>>(
    ctx,
    'occurrences',
    { ...(range ?? {}), page: String(page), pageSize: '20' },
    !!range
  );
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <Entry
        label="occurrenceMonth"
        type="month"
        value={month}
        onChange={(v) => {
          setMonth(v);
          setPage(1);
        }}
      />
      {value && (
        <p>
          {ht('originalOn')}: {value.originalOn}
        </p>
      )}
      {!range ? (
        <Empty>{ht('validDate')}</Empty>
      ) : (
        <QueryBody query={q}>
          {(d) => (
            <>
              {!d.items.length && <Empty>{ht('noOccurrences')}</Empty>}
              <div className="grid gap-2 sm:grid-cols-2">
                {d.items.map((o) => (
                  <article className="space-y-2 rounded border p-3" key={o.id}>
                    <p>
                      {o.originalOn} · {ht('occurrence.' + o.status)}
                    </p>
                    <Issues codes={o.unavailableCodes} />
                    <Button
                      type="button"
                      variant={value?.id === o.id ? 'secondary' : 'outline'}
                      disabled={!o.canSelect}
                      onClick={() => onChange(o)}
                    >
                      {ht(value?.id === o.id ? 'selected' : 'select')}
                    </Button>
                  </article>
                ))}
              </div>
              <Pager
                page={d.page}
                pageSize={d.pageSize}
                total={d.total}
                onPage={setPage}
                busy={q.isFetching}
              />
            </>
          )}
        </QueryBody>
      )}
    </section>
  );
}
