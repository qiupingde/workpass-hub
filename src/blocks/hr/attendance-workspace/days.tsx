import { useState } from 'react';

import type {
  AttendanceConfiguration,
  AttendanceDay,
  AttendanceMonth,
  AttendancePage,
  AttendanceSession,
} from '@/config/hr/attendance';
import { DataTable } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { Minutes } from '../scheduling-workspace/common';
import { Calculation } from './calculation';
import {
  at,
  attendanceDate,
  Codes,
  Empty,
  ErrorNotice,
  Field,
  Notice,
  panelClass,
  QueryBody,
  selectClass,
  Summary,
  timestamp,
} from './common';
import { CorrectionForm } from './correction-form';
import { Events } from './events';
import { SitePicker } from './site-picker';
import {
  useAttendanceQuery,
  useAttendanceWrite,
  type AttendanceContext,
} from './use-attendance';

const anomalyCodes = [
  'missing_in',
  'missing_out',
  'missing_break_end',
  'late',
  'early',
  'short_work',
  'absence_candidate',
  'evidence_review_required',
  'ambiguous_timestamp',
  'duplicate_in',
  'duplicate_out',
  'nested_break',
  'out_during_break',
  'site_mismatch',
  'interval_too_long',
];
function DayActions({
  ctx,
  day,
}: {
  ctx: AttendanceContext;
  day: AttendanceDay;
}) {
  const [reason, setReason] = useState('');
  const write = useAttendanceWrite(ctx);
  if (!day.canCreatePlaceholder && !day.canCancelPlaceholder) return null;
  return (
    <div className="space-y-3">
      <Field label={at('placeholderReason')}>
        <Textarea
          value={reason}
          maxLength={1000}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <ErrorNotice error={write.error} />
      <Button
        variant="outline"
        disabled={!reason.trim() || write.isPending}
        onClick={() =>
          write.mutate(
            day.canCancelPlaceholder
              ? {
                  action: 'placeholder.cancel',
                  data: {
                    id: day.id,
                    version: day.version,
                    reason: reason.trim(),
                  },
                }
              : {
                  action: 'placeholder.create',
                  data: {
                    personId: day.personId,
                    businessDate: day.businessDate,
                    reason: reason.trim(),
                  },
                }
          )
        }
      >
        {at(
          day.canCancelPlaceholder ? 'withdrawPlaceholder' : 'createPlaceholder'
        )}
      </Button>
    </div>
  );
}
function Sessions({
  ctx,
  personId,
  date,
  timezone,
  onEvent,
}: {
  ctx: AttendanceContext;
  personId: string;
  date: string;
  timezone: string;
  onEvent: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const query = useAttendanceQuery<AttendancePage<AttendanceSession>>(
    ctx,
    'sessions',
    {
      personId,
      month: date.slice(0, 7),
      businessDate: date,
      page: String(page),
      pageSize: '20',
    }
  );
  return (
    <section className={panelClass}>
      <h3 className="text-lg font-semibold">{at('workPeriods')}</h3>
      <QueryBody query={query}>
        {(data) => (
          <>
            <DataTable
              data={data.items}
              total={data.total}
              page={page}
              pageSize={20}
              onPageChange={setPage}
              rowKey={(x) => x.id}
              emptyText={at('noSessions')}
              columns={[
                { header: at('site'), cell: (r) => r.siteName },
                {
                  header: at('period'),
                  cell: (r) =>
                    `${timestamp(r.startAt, timezone)} – ${timestamp(r.endAt, timezone)}`,
                },
                {
                  header: at('status'),
                  cell: (r) => (
                    <div>
                      {at('sessionStatus.' + r.status)}
                      <Codes codes={r.anomalies.map((x) => x.code)} />
                    </div>
                  ),
                },
                {
                  header: at('breaks'),
                  cell: (r) => (
                    <div className="space-y-1">
                      {r.breakIntervals.map((x, i) => (
                        <p key={i}>
                          {timestamp(x.startAt, timezone)} –{' '}
                          {timestamp(x.endAt, timezone)}
                        </p>
                      ))}
                    </div>
                  ),
                },
                {
                  header: at('sourceEvents'),
                  cell: (r) => (
                    <div className="flex flex-wrap gap-2">
                      {r.eventIds.map((id, i) => (
                        <Button
                          key={id}
                          variant="outline"
                          size="sm"
                          onClick={() => onEvent(id)}
                        >
                          {at('viewEvent')} {i + 1}
                        </Button>
                      ))}
                    </div>
                  ),
                },
              ]}
            />
            {page > Math.max(1, Math.ceil(data.total / 20)) && (
              <Button
                onClick={() => setPage(Math.max(1, Math.ceil(data.total / 20)))}
              >
                {at('lastPage')}
              </Button>
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function DayDetail({
  ctx,
  personId,
  date,
  configuration,
  onClose,
  onEvent,
  onCorrection,
  supersedesId,
}: {
  ctx: AttendanceContext;
  personId: string;
  date: string;
  configuration: AttendanceConfiguration;
  onClose: () => void;
  onEvent: (id: string) => void;
  onCorrection: (id: string) => void;
  supersedesId?: string;
}) {
  const query = useAttendanceQuery<AttendanceMonth>(ctx, 'days', {
    personId,
    month: date.slice(0, 7),
  });
  const [correcting, setCorrecting] = useState(!!supersedesId);
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-xl font-semibold">
          {at('dayDetail')} · {attendanceDate(date)}
        </h2>
        <Button variant="outline" onClick={onClose}>
          {at('close')}
        </Button>
      </div>
      <QueryBody query={query}>
        {(month) => {
          const day = month.days.find((x) => x.businessDate === date);
          if (!day || day.status === 'outside_scope')
            return <Empty>{at('outsideScope')}</Empty>;
          return (
            <>
              <section className={panelClass}>
                <Summary
                  rows={[
                    [at('person'), month.personName],
                    [at('status'), at('dayStatus.' + day.status)],
                    [
                      at('actualMinutes'),
                      <Minutes value={day.actualMinutes} />,
                    ],
                    [
                      at('expectedMinutes'),
                      <Minutes value={day.expectedMinutes} />,
                    ],
                    [at('lateMinutes'), <Minutes value={day.lateMinutes} />],
                    [
                      at('earlyMinutes'),
                      <Minutes value={day.earlyDepartureMinutes} />,
                    ],
                    [at('shortMinutes'), <Minutes value={day.shortMinutes} />],
                    [at('eventCount'), day.eventCount],
                  ]}
                />
                {day.employmentInScope === false && (
                  <Notice>{at('outsideEmployment')}</Notice>
                )}
                <Codes codes={day.anomalyCodes} />
                <DayActions ctx={ctx} day={day} />
                {day.canRequestCorrection && !correcting && (
                  <Button onClick={() => setCorrecting(true)}>
                    {at('requestCorrection')}
                  </Button>
                )}
              </section>
              {correcting && day.canRequestCorrection && (
                <CorrectionForm
                  ctx={ctx}
                  day={day}
                  configuration={configuration}
                  onClose={() => setCorrecting(false)}
                  onCreated={onCorrection}
                  supersedesId={supersedesId}
                />
              )}
              <Sessions
                ctx={ctx}
                personId={personId}
                date={date}
                timezone={day.timezone}
                onEvent={onEvent}
              />
              <Events
                ctx={ctx}
                personId={personId}
                month={date.slice(0, 7)}
                businessDate={date}
                timezone={day.timezone}
                onEvent={onEvent}
              />
              <Calculation
                ctx={ctx}
                personId={personId}
                date={date}
                latestId={day.latestCalculationId}
                onEvent={onEvent}
              />
            </>
          );
        }}
      </QueryBody>
    </section>
  );
}
export function Days({
  ctx,
  personId,
  month,
  anomalies,
  onDay,
}: {
  ctx: AttendanceContext;
  personId: string;
  month: string;
  anomalies?: boolean;
  onDay: (date: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [code, setCode] = useState('');
  const query = useAttendanceQuery<
    AttendanceMonth | AttendancePage<AttendanceDay>
  >(ctx, anomalies ? 'anomalies' : 'days', {
    personId,
    month,
    ...(anomalies
      ? { page: String(page), pageSize: '20', ...(code ? { code } : {}) }
      : {}),
  });
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">
        {at(anomalies ? 'anomalies' : 'days')}
      </h2>
      <Notice>{at('daysHelp')}</Notice>
      {anomalies && (
        <Field label={at('anomalyType')}>
          <select
            className={selectClass}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{at('all')}</option>
            {anomalyCodes.map((x) => (
              <option key={x} value={x}>
                {at('reason.' + x)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <QueryBody query={query}>
        {(data) => {
          const rows = 'days' in data ? data.days : data.items;
          const total = 'days' in data ? rows.length : data.total;
          return (
            <>
              <DataTable
                data={rows}
                total={total}
                page={anomalies ? page : 1}
                pageSize={anomalies ? 20 : 31}
                onPageChange={setPage}
                rowKey={(x) => x.businessDate}
                emptyText={at('noDays')}
                onRefresh={() => query.refetch()}
                columns={[
                  {
                    header: at('businessDate'),
                    cell: (r) => attendanceDate(r.businessDate),
                  },
                  {
                    header: at('status'),
                    cell: (r) => at('dayStatus.' + r.status),
                  },
                  {
                    header: at('actualMinutes'),
                    cell: (r) => <Minutes value={r.actualMinutes} />,
                  },
                  {
                    header: at('exceptions'),
                    cell: (r) => <Codes codes={r.anomalyCodes} />,
                  },
                  {
                    header: at('actions'),
                    cell: (r) =>
                      r.status !== 'outside_scope' && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onDay(r.businessDate)}
                        >
                          {at('viewDay')}
                        </Button>
                      ),
                  },
                ]}
              />
              {anomalies && page > Math.max(1, Math.ceil(total / 20)) && (
                <Button
                  onClick={() => setPage(Math.max(1, Math.ceil(total / 20)))}
                >
                  {at('lastPage')}
                </Button>
              )}
            </>
          );
        }}
      </QueryBody>
    </section>
  );
}

/** One work date across every employee the reader may see (optionally one site). */
export function DayQueue({
  ctx,
  initialDate,
  onDay,
}: {
  ctx: AttendanceContext;
  initialDate: string;
  onDay: (date: string, personId: string) => void;
}) {
  const [businessDate, setBusinessDate] = useState(initialDate);
  const [siteId, setSiteId] = useState('');
  const [code, setCode] = useState('');
  const [page, setPage] = useState(1);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(businessDate);
  const query = useAttendanceQuery<AttendancePage<AttendanceDay>>(
    ctx,
    'anomalies',
    {
      scope: 'day',
      businessDate,
      page: String(page),
      pageSize: '20',
      ...(siteId ? { siteId } : {}),
      ...(code ? { code } : {}),
    },
    valid
  );
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">{at('dayQueue')}</h2>
      <Notice>{at('dayQueueHelp')}</Notice>
      <div className="grid items-start gap-4 md:grid-cols-3">
        <Field label={at('businessDate')}>
          <Input
            type="date"
            value={businessDate}
            onChange={(e) => {
              setBusinessDate(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        {valid && (
          <div className="space-y-2">
            <SitePicker
              ctx={ctx}
              date={businessDate}
              value={siteId}
              onChange={(site) => {
                setSiteId(site.id);
                setPage(1);
              }}
            />
            {siteId && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSiteId('');
                  setPage(1);
                }}
              >
                {at('allSites')}
              </Button>
            )}
          </div>
        )}
        <Field label={at('anomalyType')}>
          <select
            className={selectClass}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{at('all')}</option>
            {anomalyCodes.map((x) => (
              <option key={x} value={x}>
                {at('reason.' + x)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {valid && (
        <QueryBody query={query}>
          {(data) => (
            <DataTable
              data={data.items}
              total={data.total}
              page={page}
              pageSize={20}
              onPageChange={setPage}
              rowKey={(x) => x.personId + ':' + x.businessDate}
              emptyText={at('noDays')}
              onRefresh={() => query.refetch()}
              columns={[
                { header: at('person'), cell: (r) => r.personName },
                {
                  header: at('status'),
                  cell: (r) => at('dayStatus.' + r.status),
                },
                {
                  header: at('actualMinutes'),
                  cell: (r) => <Minutes value={r.actualMinutes} />,
                },
                {
                  header: at('exceptions'),
                  cell: (r) => <Codes codes={r.anomalyCodes} />,
                },
                {
                  header: at('actions'),
                  cell: (r) => (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onDay(r.businessDate, r.personId)}
                    >
                      {at('viewDay')}
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </QueryBody>
      )}
    </section>
  );
}
