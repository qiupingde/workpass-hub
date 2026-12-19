import { useState } from 'react';
import {
  Activity,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  Clock3,
  FileText,
  Filter,
  FolderOpen,
  HardHat,
  Search,
  UserRound,
  Wallet,
} from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import { Link } from '@/core/i18n/navigation';
import { APPLICATION_STATUSES, type HrTimeline } from '@/config/hr/types';
import { hrEventMessageKey, hrSystemText, hrTaskTitle } from '@/lib/hr-display';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { stamp, t } from './helpers';
import { Empty, Panel } from './primitives';
import { Source } from './types';

export function eventTitle(e: HrTimeline) {
  const label = tDynamic(hrEventMessageKey(e.eventType));
  if (
    e.eventType.startsWith('application_') &&
    APPLICATION_STATUSES.includes(
      e.eventType.slice(12) as (typeof APPLICATION_STATUSES)[number]
    )
  )
    return t('applications') + ' · ' + t('status.' + e.eventType.slice(12));
  if (!label.startsWith('hr.')) return label;
  if (e.sourceType === 'record') {
    const k = e.eventType.replace(/_(updated|recorded)$/, '');
    return (
      t('record.' + k) +
      ' · ' +
      t(e.eventType.endsWith('_updated') ? 'updated' : 'recorded')
    );
  }
  return hrSystemText(e.title);
}

function taskEventTitle(e: HrTimeline) {
  if (e.sourceType !== 'task') return hrSystemText(e.title);
  try {
    const details = JSON.parse(e.detailsJson);
    return hrTaskTitle({
      ...(details.before ?? details.after ?? {}),
      title: e.title,
    });
  } catch {
    return hrSystemText(e.title);
  }
}

export function Timeline({
  events,
  actorName,
  onSource,
  faceManage = false,
}: {
  events: HrTimeline[];
  actorName: (id: string | null) => string;
  onSource: (s: Source) => void;
  faceManage?: boolean;
}) {
  const [categories, setCategories] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const allCats = Array.from(new Set(events.map((e) => e.category))).sort();
  const filtered = events
    .filter(
      (e) =>
        (!categories.length || categories.includes(e.category)) &&
        (!from || e.occurredOn >= from) &&
        (!to || e.occurredOn <= to) &&
        (!search ||
          (eventTitle(e) + ' ' + e.title + ' ' + e.detailsJson)
            .toLowerCase()
            .includes(search.toLowerCase()))
    )
    .sort(
      (a, b) =>
        b.occurredOn.localeCompare(a.occurredOn) || b.createdAt - a.createdAt
    );
  const icons: Record<string, typeof Activity> = {
    profile: UserRound,
    application: BriefcaseBusiness,
    document: FileText,
    documents: FileText,
    employment: HardHat,
    finance: Wallet,
    time: Clock3,
    record: FolderOpen,
  };
  return (
    <Panel
      title={t('timeline')}
      description={t('timelineHelp')}
      action={
        <span className="hr-pill">
          {filtered.length} {t('events')}
        </span>
      }
    >
      <div className="bg-background space-y-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="text-muted-foreground mr-1 size-4" />
          <span className="text-muted-foreground mr-2 text-xs">
            {t('filterType')}
          </span>
          <button
            className={
              'rounded-full border px-3 py-1.5 text-xs ' +
              (!categories.length
                ? 'border-primary bg-accent text-primary'
                : 'bg-card')
            }
            onClick={() => setCategories([])}
          >
            {t('allTypes')}
          </button>
          {allCats.map((c) => (
            <button
              key={c}
              aria-pressed={categories.includes(c)}
              onClick={() =>
                setCategories((old) =>
                  old.includes(c) ? old.filter((x) => x !== c) : [...old, c]
                )
              }
              className={
                'rounded-full border px-3 py-1.5 text-xs ' +
                (categories.includes(c)
                  ? 'border-primary bg-accent text-primary'
                  : 'bg-card text-muted-foreground')
              }
            >
              {categories.includes(c) && (
                <Check className="mr-1 inline size-3" />
              )}
              {t('category.' + c)}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_170px_170px_auto]">
          <div className="relative">
            <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
            <Input
              className="bg-card pl-9"
              aria-label={t('searchTimeline')}
              placeholder={t('searchTimeline')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            {t('from')}
            <input
              aria-label={t('from')}
              className="hr-select"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            {t('to')}
            <input
              aria-label={t('to')}
              className="hr-select"
              type="date"
              min={from}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <Button
            variant="ghost"
            onClick={() => {
              setCategories([]);
              setFrom('');
              setTo('');
              setSearch('');
            }}
          >
            {t('reset')}
          </Button>
        </div>
      </div>
      {filtered.length ? (
        <div className="hr-timeline relative mt-6 space-y-1">
          {filtered.map((e) => {
            const Icon = icons[e.category] ?? Activity;
            return (
              <article key={e.id} className="relative flex gap-4 py-4">
                <span className="border-border bg-card text-primary relative z-10 mt-1 flex size-10 shrink-0 items-center justify-center rounded-full border">
                  <Icon className="size-4" />
                </span>
                <div className="bg-card min-w-0 flex-1 rounded-lg border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        {eventTitle(e)}
                      </span>
                      <span className="hr-pill">
                        {t('category.' + e.category)}
                      </span>
                    </div>
                    <time className="text-muted-foreground font-mono text-xs">
                      {e.occurredOn}
                    </time>
                  </div>
                  {e.title !== eventTitle(e) &&
                    ['task', 'record'].includes(e.sourceType) && (
                      <p className="text-muted-foreground mt-2 text-sm">
                        {taskEventTitle(e)}
                      </p>
                    )}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-muted-foreground text-[11px]">
                      {t('recordedAt')} {stamp(e.createdAt)} ·{' '}
                      {actorName(e.actorUserId)}
                    </p>
                    {e.sourceType === 'clock' ? (
                      faceManage && (
                        <Link
                          href={
                            '/hr-face?companyId=' +
                            encodeURIComponent(e.companyId)
                          }
                          className="hr-action text-xs"
                        >
                          {t('face.title')}
                        </Link>
                      )
                    ) : e.sourceType === 'leave' ? (
                      <Link
                        href={
                          '/hr-leave?companyId=' +
                          encodeURIComponent(e.companyId)
                        }
                        className="hr-action text-xs"
                      >
                        {t('leave.title')}
                      </Link>
                    ) : (
                      <button
                        className="hr-action inline-flex items-center gap-1 text-xs"
                        onClick={() =>
                          onSource({ type: e.sourceType, id: e.sourceId })
                        }
                      >
                        {t('viewSource')}
                        <ChevronRight className="size-3" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <Empty
          text={events.length ? t('noMatchingEvents') : t('emptyTimeline')}
        />
      )}
    </Panel>
  );
}
