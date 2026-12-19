import { useMemo, useState } from 'react';
import { CalendarClock, ChevronRight } from 'lucide-react';

import { tDynamic } from '@/core/i18n/dynamic';
import type { HrPerson } from '@/config/hr/types';
import { daysUntil, groupDeadlines, type Deadline } from '@/lib/hr-deadlines';
import { RecordGrid } from '@/components/hr/record-grid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

const t = (key: string) => tDynamic('hr.expiry.' + key);
export function ExpiryList({
  rows,
  people,
  today,
  compact = false,
  onPerson,
  onSource,
  onViewAll,
}: {
  rows: Deadline[];
  people: HrPerson[];
  today: string;
  compact?: boolean;
  onPerson: (id: string) => void;
  onSource: (source: Deadline['source']) => void;
  onViewAll?: () => void;
}) {
  const [urgency, setUrgency] = useState('all'),
    [range, setRange] = useState(60),
    [kind, setKind] = useState('all'),
    [search, setSearch] = useState('');
  const due = useMemo(
    () =>
      rows.filter(
        (row) => daysUntil(row.date, today) <= (compact ? 60 : range)
      ),
    [rows, today, range, compact]
  );
  const overdue = due.filter((row) => daysUntil(row.date, today) < 0).length;
  const names = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const filtered = due.filter((row) => {
    const days = daysUntil(row.date, today),
      person = names.get(row.personId);
    return (
      (urgency === 'all' || (urgency === 'overdue' ? days < 0 : days >= 0)) &&
      (kind === 'all' || row.kind === kind) &&
      (!search ||
        [
          person?.fullName,
          person?.personnelCode,
          person?.passportNumber,
          person?.fin,
          row.title,
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase().trim()))
    );
  });
  const groups = groupDeadlines(filtered, people);
  const label = (item: Deadline) => item.title || t('kind_' + item.kind);
  const relative = (date: string) => {
    const days = daysUntil(date, today);
    return days < 0
      ? t('overdueDays').replace('%days%', String(-days))
      : days === 0
        ? t('today')
        : t('remainingDays').replace('%days%', String(days));
  };
  if (compact)
    return (
      <div>
        <p className="text-muted-foreground mb-2 text-xs">
          {t('summary')
            .replace('%people%', String(groups.length))
            .replace('%items%', String(due.length))}{' '}
          · {t('overdueCount').replace('%count%', String(overdue))}
        </p>
        <div className="divide-y">
          {groups.slice(0, 5).map((group) => (
            <button
              key={group.id}
              className="flex w-full items-center gap-3 py-3 text-left"
              onClick={() => onPerson(group.id)}
            >
              <CalendarClock
                className={
                  'size-4 shrink-0 ' +
                  (group.nearest.date < today
                    ? 'text-destructive'
                    : 'text-amber-600')
                }
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {group.person.fullName}
                </span>
                <span className="text-muted-foreground mt-1 block truncate text-xs">
                  {label(group.nearest)}
                  {group.items.length > 1
                    ? ' · ' +
                      t('itemCount').replace(
                        '%count%',
                        String(group.items.length)
                      )
                    : ''}
                </span>
              </span>
              <span className="shrink-0 text-xs">
                {relative(group.nearest.date)}
              </span>
              <ChevronRight className="size-3 shrink-0" />
            </button>
          ))}
        </div>
        {!groups.length && (
          <p className="text-muted-foreground py-6 text-center text-sm">
            {t('empty')}
          </p>
        )}
        {onViewAll && (
          <Button variant="ghost" className="mt-3 w-full" onClick={onViewAll}>
            {t('viewAll')}
            <ChevronRight />
          </Button>
        )}
      </div>
    );
  return (
    <div className="space-y-5">
      <div
        className="flex flex-wrap items-center gap-2"
        aria-label={t('urgency')}
      >
        {['all', 'overdue', 'upcoming'].map((value) => (
          <Button
            key={value}
            size="sm"
            variant={urgency === value ? 'default' : 'outline'}
            onClick={() => setUrgency(value)}
            aria-pressed={urgency === value}
          >
            {t(value)}{' '}
            <span className="ml-1 tabular-nums">
              {value === 'all'
                ? due.length
                : value === 'overdue'
                  ? overdue
                  : due.length - overdue}
            </span>
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground mr-1 text-xs">
          {t('window')}
        </span>
        {[30, 60, 90].map((value) => (
          <Button
            key={value}
            size="sm"
            variant={range === value ? 'secondary' : 'ghost'}
            aria-pressed={range === value}
            onClick={() => setRange(value)}
          >
            {t('days').replace('%days%', String(value))}
          </Button>
        ))}
        <Input
          className="h-9 w-full sm:ml-auto sm:w-72"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('search')}
          placeholder={t('search')}
        />
      </div>
      <div className="flex flex-wrap gap-1.5" aria-label={t('types')}>
        {['all', ...new Set(due.map((row) => row.kind))].map((value) => (
          <Button
            key={value}
            size="sm"
            variant={kind === value ? 'secondary' : 'ghost'}
            aria-pressed={kind === value}
            onClick={() => setKind(value)}
          >
            {value === 'all' ? t('allTypes') : t('kind_' + value)}
          </Button>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        {t('summary')
          .replace('%people%', String(groups.length))
          .replace('%items%', String(filtered.length))}
      </p>
      <RecordGrid
        rows={groups}
        emptyText={t('empty')}
        columns={[
          {
            header: t('person'),
            cell: (group) => (
              <button
                className="hr-action text-left"
                onClick={() => onPerson(group.id)}
              >
                {group.person.fullName}
                <span className="text-muted-foreground mt-1 block text-xs">
                  {group.person.personnelCode}
                </span>
              </button>
            ),
          },
          {
            header: t('materials'),
            cell: (group) => (
              <div className="min-w-48">
                <button
                  className="hr-action text-left"
                  onClick={() => onSource(group.nearest.source)}
                >
                  {label(group.nearest)}
                </button>
                {group.items.length > 1 && (
                  <details className="mt-2">
                    <summary className="text-primary cursor-pointer text-xs">
                      {t('otherItems').replace(
                        '%count%',
                        String(group.items.length - 1)
                      )}
                    </summary>
                    <div className="mt-2 space-y-2">
                      {group.items.slice(1).map((item) => (
                        <button
                          key={item.id}
                          className="flex w-full gap-3 text-left text-xs"
                          onClick={() => onSource(item.source)}
                        >
                          <span className="hr-action flex-1">
                            {label(item)}
                          </span>
                          <span className="tabular-nums">{item.date}</span>
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            ),
          },
          {
            header: t('nearest'),
            cell: (group) => (
              <span className="font-mono text-xs">{group.nearest.date}</span>
            ),
          },
          {
            header: t('urgency'),
            cell: (group) => (
              <span
                className={
                  group.nearest.date < today
                    ? 'text-destructive'
                    : 'text-amber-700 dark:text-amber-400'
                }
              >
                {relative(group.nearest.date)}
              </span>
            ),
          },
          {
            header: t('action'),
            cell: (group) => (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onSource(group.nearest.source)}
              >
                {t('handle')}
              </Button>
            ),
          },
        ]}
      />
    </div>
  );
}
