import { useState } from 'react';

import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { RosterHistoryEntry, RosterPage } from '@/config/hr/roster';
import type { SchedulePage, ScheduleSnapshot } from '@/config/hr/scheduling';
import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

import { ScheduleDaySources } from '../holiday-observances/day-explanation';
import { PreviewResult } from '../scheduling-workspace/preview-result';
import {
  Minutes,
  Notice,
  Pager,
  panelClass,
  QueryBody,
  rt,
  st,
  Summary,
} from './common';
import { SourceSummary } from './source-summary';
import {
  useExactQuery,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

function HistoryRecord({
  ctx,
  entry,
}: {
  ctx: RosterContext;
  entry: RosterHistoryEntry;
}) {
  const snapshot = useExactQuery<SchedulePage<ScheduleSnapshot>>(
    ctx,
    '/api/hr/scheduling',
    { view: 'snapshots', id: entry.id, personId: entry.personId },
    entry.type === 'schedule_snapshot'
  );
  const actual = useExactQuery<AttendanceCalculation>(
    ctx,
    '/api/hr/attendance',
    { view: 'calculation', id: entry.id },
    entry.type === 'attendance_calculation'
  );
  if (entry.type === 'schedule_snapshot')
    return (
      <QueryBody query={snapshot}>
        {(data) => {
          const row = data.items.find((r) => r.id === entry.id);
          return row ? (
            <article className={panelClass}>
              <Notice>{rt('savedHistoryHelp')}</Notice>
              {row.preview.source.scheduleSource && (
                <section className="space-y-2">
                  <h4 className="font-semibold">{rt('savedSource')}</h4>
                  <SourceSummary source={row.preview.source.scheduleSource} />
                </section>
              )}
              <PreviewResult
                result={row.preview}
                companyId={ctx.companyId}
                readOnly
              />
            </article>
          ) : (
            <Notice>{rt('recordUnavailable')}</Notice>
          );
        }}
      </QueryBody>
    );
  return (
    <QueryBody query={actual}>
      {(row) => (
        <article className={panelClass}>
          <h4 className="font-semibold">
            {rt('history.attendance_calculation')}
          </h4>
          <Notice>
            {rt(
              row.sourceCurrent === true
                ? 'historyCurrent'
                : row.sourceCurrent === false
                  ? 'historyStale'
                  : 'savedHistoryHelp'
            )}
          </Notice>
          {row.source.scheduleSource && (
            <section className="space-y-2">
              <h4 className="font-semibold">{rt('savedSource')}</h4>
              <SourceSummary source={row.source.scheduleSource} />
            </section>
          )}
          <ScheduleDaySources
            days={row.calendar}
            companyId={ctx.companyId}
            saved
          />
          <Summary
            rows={[
              [rt('person'), row.personName],
              [rt('businessDate'), row.businessDate],
              [rt('shiftRevision'), row.source.shiftRevision],
              [rt('rawEvents'), row.eventIds.length],
            ]}
          />
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                'plannedMinutes',
                'expectedMinutes',
                'observedMinutes',
                'netObservedMinutes',
                'roundingDeltaMinutes',
              ] as const
            ).map((key) => (
              <div key={key}>
                <p>{st(key)}</p>
                <Minutes value={row[key]} />
              </div>
            ))}
          </div>
          {row.buckets && (
            <div className="grid gap-3 sm:grid-cols-3">
              {Object.entries(row.buckets).map(([key, value]) => (
                <div key={key}>
                  <p>{st('bucket.' + key)}</p>
                  <Minutes value={value} />
                </div>
              ))}
            </div>
          )}
          {row.blockers.length > 0 && (
            <Notice>
              {rt('savedBlockers')}:{' '}
              {row.blockers
                .map((code) => {
                  const text = st('explanation.' + code);
                  return text.startsWith('hr.') ? rt('contactHR') : text;
                })
                .join(' · ')}
            </Notice>
          )}
          <Notice>{rt('historyReadOnly')}</Notice>
        </article>
      )}
    </QueryBody>
  );
}
export function DayHistory({
  ctx,
  personId,
  date,
}: {
  ctx: RosterContext;
  personId: string;
  date: string;
}) {
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<RosterHistoryEntry | null>(null);
  const query = useRosterQuery<RosterPage<RosterHistoryEntry>>(ctx, 'history', {
    personId,
    businessDate: date,
    page: String(page),
    pageSize: '10',
  });
  return (
    <section className="space-y-3">
      <h3 className="text-xl font-semibold">{rt('history')}</h3>
      <Notice>{rt('historyIndependent')}</Notice>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length && <p>{rt('noHistory')}</p>}
            {data.items.map((entry) => (
              <article className={panelClass} key={entry.type + entry.id}>
                <p>
                  {rt('history.' + entry.type)} ·{' '}
                  {displayDateTime(
                    new Date(entry.createdAt),
                    intlLocale(getLocale())
                  )}
                </p>
                <p className="text-xs break-all">{entry.id}</p>
                {entry.canOpenRecord ? (
                  <Button variant="outline" onClick={() => setSelected(entry)}>
                    {rt('openExactRecord')}
                  </Button>
                ) : (
                  <p>{rt('contactHR')}</p>
                )}
              </article>
            ))}
            <Pager
              page={page}
              pageSize={10}
              total={data.total}
              onPage={(p) => {
                setPage(p);
                setSelected(null);
              }}
            />
            {selected && (
              <>
                <Button variant="outline" onClick={() => setSelected(null)}>
                  {rt('close')}
                </Button>
                <HistoryRecord key={selected.id} ctx={ctx} entry={selected} />
              </>
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
