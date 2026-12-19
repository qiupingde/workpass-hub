import { useState } from 'react';

import type { AttendancePage, AttendancePerson } from '@/config/hr/attendance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { at, Field, QueryBody, selectClass } from './common';
import { useAttendanceQuery, type AttendanceContext } from './use-attendance';

export function PersonPicker({
  ctx,
  month,
  view = 'people',
  value,
  name,
  onChange,
}: {
  ctx: AttendanceContext;
  month: string;
  view?: 'people' | 'site-access-people';
  value: string;
  name: string;
  onChange: (person: AttendancePerson) => void;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const query = useAttendanceQuery<AttendancePage<AttendancePerson>>(
    ctx,
    view,
    {
      ...(view === 'people' ? { month } : {}),
      search,
      page: String(page),
      pageSize: '20',
    }
  );
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <Field label={at('findPerson')}>
        <Input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </Field>
      <QueryBody query={query}>
        {(data) => (
          <>
            <Field label={at('person')}>
              <select
                className={selectClass}
                value={value}
                onChange={(e) => {
                  const person = data.items.find(
                    (x) => x.id === e.target.value
                  );
                  if (person) onChange(person);
                }}
              >
                <option value="">{at('choosePerson')}</option>
                {value && !data.items.some((x) => x.id === value) && (
                  <option value={value}>{name || value}</option>
                )}
                {data.items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.personCode}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex items-center gap-3 text-sm">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {at('previous')}
              </Button>
              <span>
                {page} / {Math.max(1, Math.ceil(data.total / 20))} ·{' '}
                {data.total}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={page * 20 >= data.total}
                onClick={() => setPage(page + 1)}
              >
                {at('next')}
              </Button>
              {page > Math.max(1, Math.ceil(data.total / 20)) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setPage(Math.max(1, Math.ceil(data.total / 20)))
                  }
                >
                  {at('lastPage')}
                </Button>
              )}
            </div>
          </>
        )}
      </QueryBody>
    </div>
  );
}
