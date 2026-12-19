import { useEffect, useRef, useState } from 'react';

import type { AttendancePage, AttendanceSite } from '@/config/hr/attendance';
import { intlLocale } from '@/config/locale';
import { ApiError } from '@/lib/api-client';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import {
  at,
  Empty,
  ErrorNotice,
  Notice,
  panelClass,
  QueryBody,
} from './common';
import { PersonPicker } from './person-picker';
import { useAttendanceQuery, type AttendanceContext } from './use-attendance';
import {
  siteAccessKey,
  useAttendanceAuthority,
  useSiteAccess,
  useSiteAccessWrite,
  type EmployeeSiteAccess,
} from './use-site-access';

const number = (value: number) => displayNumber(value, intlLocale(getLocale()));
const sameSites = (left: string[], right: string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

function AccessEditor({
  ctx,
  personId,
  initial,
  query,
  authorityLocked,
}: {
  ctx: AttendanceContext;
  personId: string;
  initial: EmployeeSiteAccess;
  query: ReturnType<typeof useSiteAccess>;
  authorityLocked: boolean;
}) {
  const write = useSiteAccessWrite(ctx);
  const [base, setBase] = useState(initial);
  const [mode, setMode] = useState(initial.mode);
  const [siteIds, setSiteIds] = useState(initial.siteIds);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [page, setPage] = useState(1);
  const [siteNames, setSiteNames] = useState<Record<string, string>>({});
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const sites = useAttendanceQuery<AttendancePage<AttendanceSite>>(
    ctx,
    'site-access-sites',
    { page: String(page), pageSize: '20' },
    mode === 'selected'
  );
  useEffect(() => {
    if (!sites.data) return;
    setSiteNames((current) => ({
      ...current,
      ...Object.fromEntries(
        sites.data.items.map((site) => [site.id, site.name])
      ),
    }));
  }, [sites.data]);
  const conflict =
    (query.data !== undefined && query.data.version !== base.version) ||
    (write.error instanceof ApiError && write.error.httpStatus === 409);
  const locked =
    authorityLocked ||
    write.isPending ||
    query.isFetching ||
    query.isPaused ||
    !!query.error ||
    conflict;
  const selected = mode === 'selected' ? siteIds : [];
  const empty = mode === 'selected' && selected.length === 0;
  const dirty = mode !== base.mode || !sameSites(selected, base.siteIds);
  const replace = (value: EmployeeSiteAccess) => {
    setBase(value);
    setMode(value.mode);
    setSiteIds(value.siteIds);
    setConfirmEmpty(false);
  };
  const reload = async () => {
    const result = await query.refetch();
    if (!mounted.current || result.isError || !result.data) return;
    replace(result.data);
    setSaved(false);
    write.reset();
  };
  const save = async () => {
    if (locked || !dirty || (empty && !confirmEmpty)) return;
    setSaved(false);
    try {
      const result = await write.mutateAsync({
        personId,
        mode,
        siteIds: selected,
        version: base.version,
      });
      if (!mounted.current) return;
      replace(result);
      setSaved(true);
    } catch {
      // Keep the draft and its original version after a rejected or lost response.
    }
  };
  return (
    <section className={panelClass} aria-busy={write.isPending}>
      <Notice>{at('sites.access_help')}</Notice>
      <ErrorNotice error={query.error || write.error} />
      {conflict && <p role="alert">{at('sites.access_changed')}</p>}
      {saved && <p role="status">{at('sites.access_saved')}</p>}
      <fieldset disabled={locked} className="min-w-0 space-y-4">
        <legend className="mb-3 font-medium">{at('sites.access_title')}</legend>
        {(['company_all', 'selected'] as const).map((value) => (
          <label key={value} className="flex items-start gap-3 text-sm">
            <input
              type="radio"
              name={'site-access-mode-' + personId}
              value={value}
              checked={mode === value}
              className="mt-1 shrink-0"
              onChange={() => {
                setMode(value);
                setConfirmEmpty(false);
                setSaved(false);
              }}
            />
            <span className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
              <span className="block font-medium">{at('sites.' + value)}</span>
              <span className="text-muted-foreground block leading-6">
                {at('sites.' + value + '_help')}
              </span>
            </span>
          </label>
        ))}
        {mode === 'selected' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p aria-live="polite">
                {at('sites.selected_count')}: {number(selected.length)}
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={!selected.length}
                onClick={() => {
                  setSiteIds([]);
                  setConfirmEmpty(false);
                  setSaved(false);
                }}
              >
                {at('sites.clear_selection')}
              </Button>
            </div>
            {selected.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">{at('sites.selected')}</h3>
                <ul className="max-h-64 space-y-2 overflow-y-auto rounded-lg border p-3">
                  {selected.map((id) => {
                    const info =
                      query.data?.selectedSites?.find(
                        (site) => site.id === id
                      ) ?? base.selectedSites?.find((site) => site.id === id);
                    const name = siteNames[id] || info?.name || id;
                    return (
                      <li
                        key={id}
                        className="flex min-w-0 items-start gap-3 text-sm"
                      >
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {name}
                          {info && info.status !== 'active' && (
                            <span className="text-muted-foreground mt-1 block text-xs leading-5">
                              {at(
                                info.status === 'inactive'
                                  ? 'reason.site_inactive'
                                  : 'unknown'
                              )}
                            </span>
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="shrink-0"
                          aria-label={`${at('remove')}: ${name}`}
                          onClick={() => {
                            setSiteIds((current) =>
                              current.filter((siteId) => siteId !== id)
                            );
                            setConfirmEmpty(false);
                            setSaved(false);
                          }}
                        >
                          {at('remove')}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <QueryBody query={sites}>
              {(data) => (
                <>
                  {!data.items.length ? (
                    <Empty>{at('empty')}</Empty>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {data.items.map((site) => (
                        <label
                          key={site.id}
                          className="flex min-w-0 items-start gap-3 rounded-lg border p-3 text-sm"
                        >
                          <input
                            type="checkbox"
                            checked={selected.includes(site.id)}
                            disabled={
                              sites.isFetching ||
                              (!selected.includes(site.id) &&
                                selected.length >= 500)
                            }
                            className="mt-1 shrink-0"
                            onChange={(event) => {
                              setSiteIds((current) =>
                                event.target.checked
                                  ? [...new Set([...current, site.id])]
                                  : current.filter((id) => id !== site.id)
                              );
                              setConfirmEmpty(false);
                              setSaved(false);
                            }}
                          />
                          <span className="min-w-0 [overflow-wrap:anywhere]">
                            {site.name}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={page <= 1}
                      onClick={() => setPage(page - 1)}
                    >
                      {at('previous')}
                    </Button>
                    <span>
                      {number(page)} /{' '}
                      {number(Math.max(1, Math.ceil(data.total / 20)))}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={page * 20 >= data.total}
                      onClick={() => setPage(page + 1)}
                    >
                      {at('next')}
                    </Button>
                    {page > Math.max(1, Math.ceil(data.total / 20)) && (
                      <Button
                        type="button"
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
            {selected.length >= 500 && (
              <Notice>{at('sites.selection_limit')}</Notice>
            )}
            {empty && (
              <div className="border-destructive/40 space-y-3 rounded-lg border p-4 text-sm">
                <p>{at('sites.selected_empty')}</p>
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={confirmEmpty}
                    className="mt-1 shrink-0"
                    onChange={(event) => setConfirmEmpty(event.target.checked)}
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {at('sites.confirm_empty')}
                  </span>
                </label>
              </div>
            )}
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          disabled={locked || !dirty || (empty && !confirmEmpty)}
          onClick={() => void save()}
        >
          {at('sites.save_access')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={
            authorityLocked ||
            write.isPending ||
            query.isFetching ||
            query.isPaused
          }
          onClick={() => void reload()}
        >
          {at('sites.reload_access')}
        </Button>
      </div>
    </section>
  );
}

export function PersonAccess({
  ctx,
  personId,
  authorityLocked,
}: {
  ctx: AttendanceContext;
  personId: string;
  authorityLocked: boolean;
}) {
  const query = useSiteAccess(ctx, personId);
  const state = useAttendanceAuthority(query, siteAccessKey(ctx, personId));
  // Keep the mounted editor and its draft when a later refresh fails.
  // The editor disables saving until the current access read succeeds.
  if (state.keepData && query.data !== undefined)
    return (
      <AccessEditor
        ctx={ctx}
        personId={personId}
        initial={query.data}
        query={query}
        authorityLocked={authorityLocked}
      />
    );
  return <QueryBody query={query}>{() => null}</QueryBody>;
}

export function EmployeeSiteAccessPanel({
  ctx,
  date,
  authorityLocked = false,
}: {
  ctx: AttendanceContext;
  date: string;
  authorityLocked?: boolean;
}) {
  const [person, setPerson] = useState({ id: '', name: '' });
  return (
    <div className="space-y-5">
      <PersonPicker
        ctx={ctx}
        view="site-access-people"
        month={date.slice(0, 7)}
        value={person.id}
        name={person.name}
        onChange={setPerson}
      />
      {person.id ? (
        <PersonAccess
          key={person.id}
          ctx={ctx}
          personId={person.id}
          authorityLocked={authorityLocked}
        />
      ) : (
        <Empty>{at('choosePerson')}</Empty>
      )}
    </div>
  );
}
