import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import type {
  LeaveCalendar,
  LeaveManagementConfiguration,
} from '@/config/hr/leave-management';
import { apiGet } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { t, today } from '../workspace/helpers';
import type { LeaveCapabilities } from './capabilities';
import { Empty, ErrorNotice, Field, lt, Minutes } from './common';
import { fixedLeavePreviewCompatible } from './preview-mode';
import { RosterPreviewDetails } from './roster-display';
import { rosterDisplay } from './roster-display-model';
import { unsupportedLeaveText } from './unsupported-format';
import { managementUrl } from './use-leave-management';

const dateKey = (date: Date) => date.toISOString().slice(0, 10);
function monthDate(month: string) {
  return new Date(month + '-01T12:00:00Z');
}
export const matchesCalendarDate = (
  item: LeaveCalendar['items'][number],
  day: string
) =>
  item.teamVisibleDates
    ? item.teamVisibleDates.includes(day)
    : item.segments.length
      ? item.segments.some((segment) => segment.date === day)
      : item.startOn <= day && item.endOn >= day;

/** Never reuse a directory from a stale, failed or still-refreshing response. */
export function availableCalendarTeams(input: {
  authorized: boolean;
  fetching: boolean;
  error: unknown;
  success: boolean;
  data?: LeaveCalendar;
}) {
  return input.authorized && input.success && !input.fetching && !input.error
    ? (input.data?.teams ?? [])
    : [];
}
export function selectedCalendarTeam(
  scopeKey: string,
  selection: { scopeKey: string; id: string },
  authorized: boolean
) {
  return authorized && selection.scopeKey === scopeKey ? selection.id : '';
}

export function Calendar({
  companyId,
  userId,
  sessionId,
  capability,
  teamAccessReady,
  configuration,
}: {
  companyId: string;
  userId: string;
  sessionId: string;
  capability: LeaveCapabilities;
  teamAccessReady: boolean;
  configuration: LeaveManagementConfiguration;
}) {
  const [month, setMonth] = useState(today().slice(0, 7));
  const [mine, setMine] = useState(false);
  const [leaveType, setLeaveType] = useState('');
  const scopeKey = JSON.stringify([companyId, userId, sessionId]);
  const [teamSelection, setTeamSelection] = useState({ scopeKey, id: '' });
  const teamId = selectedCalendarTeam(scopeKey, teamSelection, teamAccessReady);
  const setTeamId = (id: string) => setTeamSelection({ scopeKey, id });
  useEffect(() => {
    setTeamId('');
  }, [companyId, userId, sessionId, teamAccessReady]);
  const [selectedDate, setSelectedDate] = useState('');
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const query = useQuery({
    queryKey: [
      'leave-management',
      userId,
      sessionId,
      companyId,
      'calendar',
      capability.selectedFormat,
      month,
      leaveType,
      teamId,
    ],
    queryFn: async () => {
      const result = await apiGet<LeaveCalendar>(
        managementUrl(companyId, 'calendar', {
          month,
          ...(leaveType ? { leaveType } : {}),
          ...(teamId ? { teamId } : {}),
        }),
        capability.roster.read && capability.selectedFormat === 'roster-v2'
          ? { headers: { 'X-WorkPass-Leave-Format': 'roster-v2' } }
          : undefined
      );
      if (
        !Array.isArray(result.items) ||
        result.items.some(
          (item) =>
            !fixedLeavePreviewCompatible(item) &&
            !rosterDisplay(
              { ...item, policyId: 'calendar' },
              capability,
              item.calculationMode,
              'calendar'
            )
        )
      )
        throw new Error(unsupportedLeaveText());
      return result;
    },
    enabled: validMonth,
  });
  const teams = availableCalendarTeams({
    authorized: teamAccessReady,
    fetching: query.isFetching,
    error: query.error,
    success: query.isSuccess,
    data: query.data,
  });
  const items =
    (!query.isFetching && !query.error ? query.data?.items : undefined)?.filter(
      (item) => !mine || item.personId === configuration.personId
    ) || [];
  const dates = useMemo(() => {
    if (!validMonth) return [];
    const first = monthDate(month);
    first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7));
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(first);
      date.setUTCDate(date.getUTCDate() + index);
      return dateKey(date);
    });
  }, [month, validMonth]);
  const matches = matchesCalendarDate;
  const visible = selectedDate
    ? items.filter((item) => matches(item, selectedDate))
    : items;
  function changeMonth(offset: number) {
    if (!validMonth) return;
    const date = monthDate(month);
    date.setUTCMonth(date.getUTCMonth() + offset);
    setMonth(dateKey(date).slice(0, 7));
    setSelectedDate('');
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={lt('month')}>
          <Input
            type="month"
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              setSelectedDate('');
            }}
          />
        </Field>
        {!!teams.length && (
          <Field label={lt('calendarTeam')}>
            <select
              className="border-input bg-background h-10 rounded-md border px-3 text-sm"
              value={teamId}
              onChange={(event) => {
                setTeamId(event.target.value);
                setSelectedDate('');
              }}
            >
              <option value="">{lt('calendarAllTeams')}</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {configuredText(
                    team.name,
                    team.nameTranslations,
                    getLocale()
                  )}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t('field.leaveType')}>
          <select
            className="border-input bg-background h-10 rounded-md border px-3 text-sm"
            value={leaveType}
            onChange={(event) => setLeaveType(event.target.value)}
          >
            <option value="">{lt('calendarAllTypes')}</option>
            {['annual', 'sick', 'unpaid', 'other'].map((type) => (
              <option key={type} value={type}>
                {t('leave.type.' + type)}
              </option>
            ))}
          </select>
        </Field>
        <Button
          variant="outline"
          size="icon"
          aria-label={t('leave.previous')}
          onClick={() => changeMonth(-1)}
          disabled={!validMonth}
        >
          <ChevronLeft />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label={t('leave.next')}
          onClick={() => changeMonth(1)}
          disabled={!validMonth}
        >
          <ChevronRight />
        </Button>
        <Button
          variant={!mine ? 'default' : 'outline'}
          onClick={() => setMine(false)}
        >
          {lt('teamCalendar')}
        </Button>
        {configuration.personId && (
          <Button
            variant={mine ? 'default' : 'outline'}
            onClick={() => setMine(true)}
          >
            {lt('mineCalendar')}
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => void query.refetch()}
          disabled={query.isFetching || !validMonth}
        >
          {lt('refresh')}
        </Button>
      </div>
      <p className="text-muted-foreground text-sm">
        {lt('calendarPrivacy')}
        {leaveType && <> · {lt('calendarFilteredPrivacy')}</>}
        {teamId && <> · {lt('calendarTeamDates')}</>}
        {query.data && <> · {query.data.timezone}</>}
      </p>
      <ErrorNotice error={query.error} />
      {query.isLoading ? (
        <p role="status">{lt('loading')}</p>
      ) : (
        query.data && (
          <>
            <div className="overflow-x-auto rounded-xl border">
              <div className="min-w-[630px]">
                <div className="bg-muted grid grid-cols-7">
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                    <div
                      className="p-3 text-center text-sm font-medium"
                      key={day}
                    >
                      {lt('weekday.' + day)}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7">
                  {dates.map((day) => {
                    const outsideMonth = !day.startsWith(month);
                    const entries = outsideMonth
                      ? []
                      : items.filter((item) => matches(item, day));
                    return (
                      <button
                        type="button"
                        key={day}
                        onClick={() => {
                          if (outsideMonth) setMonth(day.slice(0, 7));
                          setSelectedDate(day === selectedDate ? '' : day);
                        }}
                        aria-pressed={selectedDate === day}
                        aria-label={
                          outsideMonth
                            ? day + ' · ' + lt('outsideMonth')
                            : day +
                              ' · ' +
                              entries.length +
                              ' ' +
                              lt('calendarEntries')
                        }
                        className={
                          'min-h-28 border-t border-r p-2 text-left align-top ' +
                          (selectedDate === day
                            ? 'bg-primary/10 outline-primary outline-2 -outline-offset-2 '
                            : 'hover:bg-muted/60 ') +
                          (!day.startsWith(month)
                            ? 'text-muted-foreground bg-muted/20'
                            : '')
                        }
                      >
                        <span
                          className={
                            'inline-block rounded-full px-1.5 text-sm ' +
                            (day === today()
                              ? 'bg-primary text-primary-foreground'
                              : '')
                          }
                        >
                          {Number(day.slice(-2))}
                        </span>
                        <div className="mt-2 space-y-1">
                          {outsideMonth && (
                            <p className="text-muted-foreground text-xs">
                              {lt('outsideMonth')}
                            </p>
                          )}
                          {entries.slice(0, 2).map((item) => (
                            <p
                              key={item.id}
                              className={
                                'truncate rounded border px-1 py-0.5 text-xs ' +
                                (item.status === 'approved'
                                  ? 'bg-primary/10'
                                  : 'bg-background')
                              }
                            >
                              {item.personName} ·{' '}
                              {t('leave.status.' + item.status)}
                            </p>
                          ))}
                          {entries.length > 2 && (
                            <p className="text-muted-foreground text-xs">
                              +{entries.length - 2} {lt('moreEvents')}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <section className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-semibold">
                  {lt('calendarList')}
                  {selectedDate && ' · ' + selectedDate}
                </h2>
                {selectedDate && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedDate('')}
                  >
                    {t('leave.status.all')}
                  </Button>
                )}
              </div>
              {!visible.length ? (
                <Empty>{lt('calendarEmpty')}</Empty>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2">
                  {visible.map((item) => (
                    <li
                      key={item.id}
                      className="bg-card rounded-lg border p-4 text-sm"
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{item.personName}</strong>
                        <span>{t('leave.status.' + item.status)}</span>
                      </div>
                      <p className="mt-2">
                        {(item.policyName
                          ? configuredText(
                              item.policyName,
                              item.policyNameTranslations,
                              getLocale()
                            )
                          : '') ||
                          t(
                            item.leaveType
                              ? 'leave.type.' + item.leaveType
                              : 'leave.type.masked'
                          )}{' '}
                        ·{' '}
                        {item.teamVisibleDates ? (
                          item.teamVisibleDates.join(', ')
                        ) : (
                          <>
                            {item.startOn} → {item.endOn}
                          </>
                        )}
                      </p>
                      {!item.masked &&
                        !item.teamVisibleDates &&
                        item.calculationMode === 'roster' &&
                        (() => {
                          const detail = rosterDisplay(
                            { ...item, policyId: 'calendar' },
                            capability,
                            'roster',
                            'calendar'
                          );
                          return detail ? (
                            <RosterPreviewDetails value={detail} />
                          ) : null;
                        })()}
                      {!item.teamVisibleDates &&
                        item.durationMinutes !== undefined && (
                          <p className="text-muted-foreground mt-1">
                            <Minutes value={item.durationMinutes} />
                          </p>
                        )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
}
