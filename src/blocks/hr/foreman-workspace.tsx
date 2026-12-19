import { useMemo, useState } from 'react';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock3,
  HardHat,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { envConfigs } from '@/config';
import type { HrTimesheet } from '@/config/db/hr-operations-schema';
import type {
  HrAssignment,
  HrCompany,
  HrPerson,
  HrSite,
} from '@/config/hr/types';
import { intlLocale } from '@/config/locale';
import { displayNumber } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { ChoiceField } from '@/components/hr/choice-field';
import { LocaleSelector } from '@/components/locale-selector';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { ConflictButton } from './conflict-viewer';
import { ForemanNavigation } from './foreman-navigation';

const t = (key: string) => tDynamic('hr.' + key);
const choiceLabels = () => ({
  placeholder: t('choice.search'),
  emptyText: t('choice.empty'),
  limitText: t('choice.limit'),
  clearLabel: t('choice.clear'),
});
const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Singapore',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const hours = (minutes: number) =>
  displayNumber(minutes / 60, intlLocale(getLocale()), {
    maximumFractionDigits: 2,
  });
export function ForemanWorkspace({
  data,
  date,
  onDateChange,
  userName,
  loading,
  busy,
  onRefresh,
  onCompany,
  onSignOut,
  onNotifications,
  onEdit,
  onSubmit,
  onVoid,
}: {
  data: {
    companies: HrCompany[];
    permissions: readonly string[];
    membership: { personId: string | null } | null;
    company: HrCompany | null;
    people: HrPerson[];
    sites: HrSite[];
    assignments: HrAssignment[];
    timesheets: HrTimesheet[];
  };
  userName: string;
  date: string;
  onDateChange: (date: string) => void;
  loading: boolean;
  busy: boolean;
  onRefresh: () => void;
  onCompany: (id: string) => void;
  onSignOut: () => void;
  onNotifications: () => void;
  onEdit: (
    row?: HrTimesheet,
    preset?: { personId: string; siteId: string; date: string }
  ) => void;
  onSubmit: (row: HrTimesheet) => Promise<unknown>;
  onVoid: (row: HrTimesheet) => void;
}) {
  const [selectedSiteId, setSiteId] = useState(
    data.sites.length === 1 ? data.sites[0].id : ''
  );
  // A selected site may not belong to this foreman's assignment on the new day.
  const siteId = data.sites.some((site) => site.id === selectedSiteId)
    ? selectedSiteId
    : '';
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<
    'all' | 'unrecorded' | 'draft' | 'submitted' | 'approved'
  >('all');
  const dayRows = data.timesheets.filter(
    (r) =>
      r.date === date && r.status !== 'void' && (!siteId || r.siteId === siteId)
  );
  const roster = useMemo(() => {
    const pairs = new Map<string, { person: HrPerson; site: HrSite }>();
    for (const a of data.assignments) {
      if (
        a.startOn > date ||
        (a.endOn && a.endOn < date) ||
        (siteId && a.siteId !== siteId)
      )
        continue;
      const person = data.people.find((p) => p.id === a.personId);
      const site = data.sites.find((s) => s.id === a.siteId);
      if (person && site)
        pairs.set(a.personId + ':' + a.siteId, { person, site });
    }
    return [...pairs.values()].sort((a, b) =>
      a.person.fullName.localeCompare(b.person.fullName)
    );
  }, [data.assignments, data.people, data.sites, date, siteId]);
  const hasState = (personId: string, worksiteId: string, state: string) =>
    dayRows.some(
      (r) =>
        r.personId === personId &&
        r.siteId === worksiteId &&
        (state === 'draft'
          ? ['draft', 'rejected'].includes(r.status)
          : r.status === state)
    );
  const unrecorded = roster.filter(
    ({ person, site }) =>
      !dayRows.some((r) => r.personId === person.id && r.siteId === site.id)
  ).length;
  const visible = roster.filter(
    ({ person, site }) =>
      (!search ||
        [person.fullName, person.personnelCode, site.name]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (filter === 'all' ||
        (filter === 'unrecorded' &&
          !dayRows.some(
            (r) => r.personId === person.id && r.siteId === site.id
          )) ||
        hasState(person.id, site.id, filter))
  );
  const shiftDay = (delta: number) => {
    const d = new Date(date + 'T12:00:00+08:00');
    d.setUTCDate(d.getUTCDate() + delta);
    onDateChange(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Singapore',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(d)
    );
  };
  return (
    <div className="bg-background min-h-dvh pb-12">
      <header className="bg-[#213942] text-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="shrink-0 rounded-xl bg-[#85c5b5] p-2 text-[#1c3b38]">
              <HardHat className="size-6" />
            </div>
            <div>
              <p className="text-sm font-semibold">{envConfigs.app_name}</p>
              <p className="mt-1 text-xs text-[#b7cbd2]">
                {t('foreman.workspace')} · {userName}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="rounded p-2 hover:bg-white/10"
              aria-label={t('notifications.title')}
              onClick={onNotifications}
            >
              <Bell className="size-4" />
            </button>
            <LocaleSelector variant="pill" />
            <button
              aria-label={t('signOut')}
              className="rounded p-2 hover:bg-white/10"
              onClick={onSignOut}
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-5 px-4 pt-6 sm:px-6">
        {data.company && (
          <ForemanNavigation
            companyId={data.company.id}
            permissions={data.permissions}
            personId={data.membership?.personId ?? null}
          />
        )}
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">{t('foreman.title')}</h1>
            <p className="text-muted-foreground mt-2 text-sm">
              {t('foreman.help')}
            </p>
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label={t('refresh')}
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw className={loading ? 'animate-spin' : ''} />
          </Button>
        </div>
        {data.companies.length > 1 && (
          <ChoiceField
            label={t('selectCompany')}
            required
            value={data.company?.id ?? ''}
            options={data.companies.map((c) => ({
              value: c.id,
              label: c.name,
            }))}
            onChange={(id) => {
              onCompany(id);
              setSiteId('');
            }}
            labels={choiceLabels()}
            inlineLimit={0}
          />
        )}
        <section className="bg-card min-w-0 rounded-xl border p-4">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              onClick={() => shiftDay(-1)}
              aria-label={t('foreman.previousDay')}
            >
              <ChevronLeft />
            </Button>
            <input
              className="hr-select min-w-0 flex-1 text-center font-medium"
              type="date"
              aria-label={t('field.date')}
              value={date}
              onChange={(e) => {
                if (e.target.value) onDateChange(e.target.value);
              }}
            />
            <Button
              variant="outline"
              size="icon"
              onClick={() => shiftDay(1)}
              aria-label={t('foreman.nextDay')}
            >
              <ChevronRight />
            </Button>
            <Button variant="ghost" onClick={() => onDateChange(today())}>
              {t('foreman.today')}
            </Button>
          </div>
          <div className="mt-3">
            <ChoiceField
              label={t('field.siteId')}
              required
              value={siteId}
              options={[
                { value: '', label: t('foreman.allSites') },
                ...data.sites.map((site) => ({
                  value: site.id,
                  label: site.name,
                })),
              ]}
              onChange={setSiteId}
              labels={choiceLabels()}
            />
          </div>
          <div className="mt-4 grid grid-cols-3 divide-x border-t pt-4 text-center">
            <div>
              <p className="text-xl font-semibold tabular-nums">
                {roster.length}
              </p>
              <p className="text-muted-foreground mt-1 text-[11px]">
                {t('foreman.assignments')}
              </p>
            </div>
            <div>
              <p className="text-xl font-semibold text-amber-700 tabular-nums">
                {unrecorded}
              </p>
              <p className="text-muted-foreground mt-1 text-[11px]">
                {t('foreman.unrecorded')}
              </p>
            </div>
            <div>
              <p className="text-primary text-xl font-semibold tabular-nums">
                {dayRows.filter((r) => r.status === 'submitted').length}
              </p>
              <p className="text-muted-foreground mt-1 text-[11px]">
                {t('foreman.waitingReview')}
              </p>
            </div>
          </div>
        </section>
        <div className="space-y-3">
          <div className="relative">
            <Search className="text-muted-foreground absolute top-3 left-3 size-4" />
            <Input
              className="bg-card h-10 pl-9"
              placeholder={t('foreman.search')}
              aria-label={t('foreman.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {(
              ['all', 'unrecorded', 'draft', 'submitted', 'approved'] as const
            ).map((value) => (
              <button
                key={value}
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
                className={
                  'shrink-0 rounded-full border px-3 py-2 text-xs ' +
                  (filter === value
                    ? 'border-primary bg-accent text-primary font-medium'
                    : 'bg-card text-muted-foreground')
                }
              >
                {t('foreman.filter.' + value)}
              </button>
            ))}
          </div>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
          {visible.map(({ person, site }) => {
            const rows = dayRows.filter(
              (r) => r.personId === person.id && r.siteId === site.id
            );
            const dailyAggregate = rows.find((row) => !row.startTime);
            return (
              <article
                className="bg-card min-w-0 rounded-xl border p-4"
                key={person.id + site.id}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-3">
                  <span className="bg-accent text-primary flex size-11 shrink-0 items-center justify-center rounded-xl text-sm font-semibold">
                    {person.fullName.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1 basis-28">
                    <h2 className="truncate text-base font-semibold">
                      {person.fullName}
                    </h2>
                    <p className="text-muted-foreground mt-1 truncate text-xs">
                      {[person.personnelCode, site.name]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  {(!dailyAggregate ||
                    ['draft', 'rejected'].includes(dailyAggregate.status)) && (
                    <Button
                      className="h-10 shrink-0"
                      variant={rows.length ? 'outline' : 'default'}
                      onClick={() =>
                        dailyAggregate
                          ? onEdit(dailyAggregate)
                          : onEdit(undefined, {
                              personId: person.id,
                              siteId: site.id,
                              date,
                            })
                      }
                    >
                      {!dailyAggregate && <Plus />}
                      {t(
                        dailyAggregate
                          ? 'edit'
                          : rows.length
                            ? 'foreman.addShift'
                            : 'foreman.enterTime'
                      )}
                    </Button>
                  )}
                </div>
                {dailyAggregate && (
                  <p className="text-muted-foreground mt-3 text-[11px] leading-5">
                    {t('foreman.aggregateHelp')}
                  </p>
                )}
                {rows.length ? (
                  <div className="mt-4 space-y-3">
                    {rows.map((row) => (
                      <div
                        className="bg-background rounded-lg border p-3"
                        key={row.id}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-sm font-medium">
                            <Clock3 className="text-muted-foreground size-3.5" />
                            {row.startTime
                              ? row.startTime + ' – ' + row.endTime
                              : t('foreman.dailyTotal')}
                          </div>
                          <span
                            className={
                              'hr-pill ' +
                              (row.status === 'approved'
                                ? 'hr-pill-good'
                                : row.status === 'rejected'
                                  ? 'hr-pill-bad'
                                  : row.status === 'submitted'
                                    ? 'hr-pill-warn'
                                    : '')
                            }
                          >
                            {t('status.' + row.status)}
                          </span>
                        </div>
                        <div className="text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                          <span>
                            {t('field.normalHours')}:{' '}
                            <strong className="text-foreground">
                              {hours(row.normalMinutes)}
                            </strong>
                          </span>
                          <span>
                            {t('field.otHours')}:{' '}
                            <strong className="text-foreground">
                              {hours(row.otMinutes)}
                            </strong>
                          </span>
                        </div>
                        {row.reviewReason && (
                          <p className="text-destructive mt-2 text-xs">
                            {row.reviewReason}
                          </p>
                        )}
                        {data.company && (
                          <div className="mt-3">
                            <ConflictButton
                              companyId={data.company.id}
                              source={{ recordType: 'timesheet', id: row.id }}
                            />
                          </div>
                        )}
                        {['draft', 'rejected'].includes(row.status) && (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex gap-3">
                              <button
                                className="hr-action py-1 text-xs"
                                onClick={() => onEdit(row)}
                              >
                                {t('edit')}
                              </button>
                              <button
                                className="text-muted-foreground py-1 text-xs"
                                onClick={() => onVoid(row)}
                              >
                                {t('void')}
                              </button>
                            </div>
                            {row.status === 'draft' ? (
                              <Button
                                className="h-9"
                                disabled={busy}
                                onClick={() =>
                                  void onSubmit(row).catch(() => {})
                                }
                              >
                                <Send className="size-3.5" />
                                {t('foreman.submitReview')}
                              </Button>
                            ) : (
                              <span className="text-muted-foreground text-[11px]">
                                {t('foreman.editReturned')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground mt-4 text-xs">
                    {t('foreman.noTime')}
                  </p>
                )}
              </article>
            );
          })}
        </div>
        {!visible.length && (
          <div className="bg-card rounded-xl border p-8 text-center">
            <HardHat className="text-muted-foreground/50 mx-auto mb-3 size-7" />
            <p className="text-muted-foreground text-sm">
              {t(roster.length ? 'foreman.noMatch' : 'foreman.noAssignments')}
            </p>
          </div>
        )}
        <p className="text-muted-foreground pt-3 text-center text-[10px]">
          {t('timezone')} · {t('foreman.scope')}
        </p>
      </main>
    </div>
  );
}
