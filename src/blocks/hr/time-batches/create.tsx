import { useEffect, useRef, useState } from 'react';

import type {
  TimeBatchConfiguration,
  TimeBatchPage,
  TimeBatchPerson,
  TimeBatchSelection,
  TimeBatchSite,
  TimeBatchTemplate,
} from '@/config/hr/time-batches';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t } from '../workspace/helpers';
import {
  bt,
  dateValid,
  Empty,
  ErrorNotice,
  Field,
  Notice,
  Paging,
  panelClass,
  QueryBody,
  selectClass,
  Toggle,
} from './common';
import { readTimeInput, TimeInput, timeState } from './time-input';
import {
  useBatchOperations,
  useBatchQuery,
  type BatchContext,
} from './use-batches';

export function CreateBatch({
  ctx,
  configuration,
  onCreated,
}: {
  ctx: BatchContext;
  configuration: TimeBatchConfiguration;
  onCreated: (id: string) => void;
}) {
  const [date, setDate] = useState('');
  const [site, setSite] = useState<TimeBatchSite | null>(null);
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">{bt('createTitle')}</h2>
      <Notice>{bt('createHelp')}</Notice>
      <div className="grid gap-5 md:grid-cols-2">
        <Field label={bt('date')}>
          <Input
            type="date"
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setSite(null);
            }}
          />
        </Field>
        {dateValid(date) && (
          <SiteSelect
            key={date}
            ctx={ctx}
            date={date}
            site={site}
            onSite={setSite}
          />
        )}
      </div>
      {site && dateValid(date) && (
        <SelectPeople
          key={site.id + ':' + date}
          ctx={ctx}
          date={date}
          site={site}
          configuration={configuration}
          onCreated={onCreated}
        />
      )}
    </section>
  );
}
function SiteSelect({
  ctx,
  date,
  site,
  onSite,
}: {
  ctx: BatchContext;
  date: string;
  site: TimeBatchSite | null;
  onSite: (site: TimeBatchSite) => void;
}) {
  const [page, setPage] = useState(1);
  const query = useBatchQuery<TimeBatchPage<TimeBatchSite>>(ctx, 'sites', {
    date,
    page: String(page),
    pageSize: '20',
  });
  return (
    <QueryBody query={query}>
      {(data) => (
        <div className="space-y-2">
          <Field label={bt('site')}>
            <select
              className={selectClass}
              value={site?.id || ''}
              onChange={(event) => {
                const found = data.items.find(
                  (item) => item.id === event.target.value
                );
                if (found) onSite(found);
              }}
            >
              <option value="">{bt('chooseSite')}</option>
              {site && !data.items.some((item) => item.id === site.id) && (
                <option value={site.id}>{site.name}</option>
              )}
              {data.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Paging
            page={page}
            pageSize={20}
            total={data.total}
            onPage={setPage}
          />
        </div>
      )}
    </QueryBody>
  );
}
function SelectPeople({
  ctx,
  date,
  site,
  configuration,
  onCreated,
}: {
  ctx: BatchContext;
  date: string;
  site: TimeBatchSite;
  configuration: TimeBatchConfiguration;
  onCreated: (id: string) => void;
}) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  return (
    <div className="space-y-5">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(searchInput.trim());
        }}
        className="flex items-end gap-3"
      >
        <div className="max-w-lg flex-1">
          <Field label={bt('searchPeople')}>
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </Field>
        </div>
        <Button type="submit" variant="outline">
          {bt('search')}
        </Button>
      </form>
      <p className="text-muted-foreground text-sm">
        {bt('selectionResetHelp')}
      </p>
      <PeopleSelection
        key={search}
        ctx={ctx}
        date={date}
        site={site}
        search={search}
        configuration={configuration}
        onCreated={onCreated}
      />
    </div>
  );
}
function PeopleSelection({
  ctx,
  date,
  site,
  search,
  configuration,
  onCreated,
}: {
  ctx: BatchContext;
  date: string;
  site: TimeBatchSite;
  search: string;
  configuration: TimeBatchConfiguration;
  onCreated: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<'explicit' | 'all_matching'>('explicit');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [emptyTemplate, setEmptyTemplate] = useState(true);
  const [input, setInput] = useState(() => timeState(null));
  const [error, setError] = useState<Error | null>(null);
  const submitted = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const { run, busy, unresolved } = useBatchOperations();
  const disabled = busy || unresolved;
  const query = useBatchQuery<TimeBatchPage<TimeBatchPerson>>(ctx, 'people', {
    date,
    siteId: site.id,
    search,
    page: String(page),
    pageSize: '20',
  });
  const toggle = (id: string, checked: boolean) => {
    if (mode === 'explicit')
      setSelected((current) => {
        const next = new Set(current);
        if (checked) next.add(id);
        else next.delete(id);
        return next;
      });
    else
      setExcluded((current) => {
        const next = new Set(current);
        if (checked) next.delete(id);
        else next.add(id);
        return next;
      });
  };
  const create = async () => {
    if (submitted.current) return;
    setError(null);
    try {
      const template = emptyTemplate
        ? null
        : (readTimeInput(input, false) as TimeBatchTemplate);
      const selection: TimeBatchSelection =
        mode === 'explicit'
          ? { mode, personIds: [...selected].sort() }
          : { mode, search, excludedPersonIds: [...excluded].sort() };
      submitted.current = true;
      const result = await run({
        action: 'batch.create',
        data: { siteId: site.id, date, selection, template },
      });
      if (active.current) onCreated(result.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(bt('requestFailed')));
    } finally {
      submitted.current = false;
    }
  };
  return (
    <div className="space-y-5">
      <QueryBody query={query}>
        {(data) => {
          const count =
            mode === 'explicit'
              ? selected.size
              : Math.max(0, data.total - excluded.size);
          return (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled || !data.total}
                  onClick={() => {
                    setMode('all_matching');
                    setSelected(new Set());
                    setExcluded(new Set());
                  }}
                >
                  {bt('selectAllMatching')} ({data.total})
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    setMode('explicit');
                    setSelected(new Set());
                    setExcluded(new Set());
                  }}
                >
                  {bt('clearSelection')}
                </Button>
                <strong role="status">
                  {bt('selected')} {count} / {configuration.limits.maxPeople}
                </strong>
              </div>
              {mode === 'all_matching' && (
                <Notice>
                  {bt('allMatchingHelp')} · {bt('excluded')} {excluded.size}
                </Notice>
              )}
              {!data.items.length ? (
                <Empty>{bt('noPeople')}</Empty>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="p-3">{bt('select')}</th>
                        <th className="p-3">{bt('person')}</th>
                        <th className="p-3">{bt('personCode')}</th>
                        <th className="p-3">{bt('employmentStatus')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((person) => (
                        <tr className="border-b last:border-0" key={person.id}>
                          <td className="p-3">
                            <input
                              type="checkbox"
                              className="size-4"
                              aria-label={bt('select') + ' ' + person.name}
                              disabled={disabled}
                              checked={
                                mode === 'explicit'
                                  ? selected.has(person.id)
                                  : !excluded.has(person.id)
                              }
                              onChange={(event) =>
                                toggle(person.id, event.target.checked)
                              }
                            />
                          </td>
                          <td className="p-3">{person.name}</td>
                          <td className="p-3">{person.personCode}</td>
                          <td className="p-3">
                            {t('status.' + person.personnelStatus)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Paging
                page={page}
                total={data.total}
                pageSize={20}
                onPage={setPage}
                disabled={disabled}
              />
              <Toggle
                checked={emptyTemplate}
                onChange={setEmptyTemplate}
                label={bt('saveEmptyTemplate')}
                disabled={disabled}
              />
              {!emptyTemplate && (
                <TimeInput
                  value={input}
                  onChange={setInput}
                  disabled={disabled}
                />
              )}
              <ErrorNotice error={error} />
              {count > configuration.limits.maxPeople && (
                <ErrorNotice error={bt('tooManyPeople')} />
              )}
              <Button
                disabled={
                  disabled ||
                  count < 1 ||
                  count > configuration.limits.maxPeople
                }
                onClick={() => void create()}
              >
                {bt('createInputDraft')}
              </Button>
            </>
          );
        }}
      </QueryBody>
    </div>
  );
}
