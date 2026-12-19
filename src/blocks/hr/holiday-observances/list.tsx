import { useState } from 'react';

import type {
  HolidayObservanceConfiguration,
  HolidayObservanceSummary,
  HolidayPage,
  PersonalCalendarDay,
} from '@/config/hr/holiday-observances';
import { Button } from '@/components/ui/button';

import { Empty, Entry, ht, Notice, Pager, QueryBody, Select } from './common';
import { PersonalDay } from './day-explanation';
import { HolidayPersonPicker } from './pickers';
import { useHolidayQuery, type HolidayContext } from './use-holidays';
import { currentHolidayMonth, monthRange } from './validation';

export function ObservanceList({
  ctx,
  config,
  open,
}: {
  ctx: HolidayContext;
  config: HolidayObservanceConfiguration;
  open: (id: string) => void;
}) {
  const [month, setMonth] = useState(() =>
      currentHolidayMonth(config.timezone)
    ),
    [page, setPage] = useState(1),
    [status, setStatus] = useState(''),
    [scope, setScope] = useState(config.canManage ? 'manage' : 'mine'),
    [personId, setPerson] = useState(''),
    [personName, setName] = useState('');
  const range = monthRange(month),
    q = useHolidayQuery<HolidayPage<HolidayObservanceSummary>>(
      ctx,
      'observances',
      {
        ...(range ?? {}),
        scope,
        status,
        page: String(page),
        pageSize: '20',
        ...(scope === 'manage' && personId ? { personId } : {}),
      },
      !!range
    );
  return (
    <section className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Entry
          label="month"
          type="month"
          value={month}
          onChange={(v) => {
            setMonth(v);
            setPage(1);
          }}
        />
        <Select
          label="status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <option value="">{ht('allHistory')}</option>
          {(scope === 'manage'
            ? ['draft', 'confirmed', 'superseded', 'cancelled']
            : ['confirmed', 'superseded', 'cancelled']
          ).map((s) => (
            <option key={s} value={s}>
              {ht('status.' + s)}
            </option>
          ))}
        </Select>
        {config.canManage && config.canReadOwn && (
          <Select
            label="scope"
            value={scope}
            onChange={(v) => {
              setScope(v);
              setPage(1);
              setStatus('');
            }}
          >
            <option value="manage">{ht('manage')}</option>
            <option value="mine">{ht('mine')}</option>
          </Select>
        )}
      </div>
      {config.canManage && scope === 'manage' && (
        <>
          <HolidayPersonPicker
            ctx={ctx}
            value={personId}
            name={personName}
            onChange={(id, name) => {
              setPerson(id);
              setName(name);
              setPage(1);
            }}
          />
          {personId && (
            <Button
              variant="ghost"
              onClick={() => {
                setPerson('');
                setName('');
                setPage(1);
              }}
            >
              {ht('allPeople')}
            </Button>
          )}
        </>
      )}
      <Notice>{ht('historyHelp')}</Notice>
      {!range ? (
        <Empty>{ht('validDate')}</Empty>
      ) : (
        <QueryBody query={q}>
          {(d) => (
            <>
              {!d.items.length && <Empty>{ht('noRecords')}</Empty>}
              <div className="grid gap-3 md:grid-cols-2">
                {d.items.map((row) => (
                  <article
                    key={row.id}
                    className="space-y-3 rounded border p-4"
                  >
                    <h3 className="font-semibold">
                      {row.personName} · {ht('status.' + row.status)}
                    </h3>
                    <p>
                      {row.occurrence.originalOn} → {row.observedOn}
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {ht('notChecked')}
                    </p>
                    {row.canOpenRecord ? (
                      <Button variant="outline" onClick={() => open(row.id)}>
                        {ht('details')}
                      </Button>
                    ) : (
                      <Notice>{ht('restrictedSource')}</Notice>
                    )}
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
export function OwnHolidayDays({
  ctx,
  timeZone,
}: {
  ctx: HolidayContext;
  timeZone?: string;
}) {
  const [month, setMonth] = useState(() => currentHolidayMonth(timeZone)),
    range = monthRange(month);
  const q = useHolidayQuery<PersonalCalendarDay[]>(
    ctx,
    'days',
    range ?? {},
    !!range
  );
  return (
    <section className="space-y-4">
      <Entry label="month" type="month" value={month} onChange={setMonth} />
      <Notice>{ht('daysHelp')}</Notice>
      {range && (
        <QueryBody query={q}>
          {(days) => (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {days.map((day) => (
                <article key={day.date} className="rounded border p-3">
                  <PersonalDay day={day} companyId={ctx.companyId} />
                </article>
              ))}
            </div>
          )}
        </QueryBody>
      )}
    </section>
  );
}
