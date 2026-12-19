import { useState } from 'react';

import type {
  AttendanceCorrectionOperation,
  AttendanceEventKind,
  AttendanceEventSummary,
  AttendancePage,
  AttendanceSession,
} from '@/config/hr/attendance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  at,
  attendanceDate,
  ErrorNotice,
  Field,
  fromLocalDateTime,
  localDateTime,
  QueryBody,
  selectClass,
  timestamp,
} from './common';
import { SitePicker } from './site-picker';
import { useAttendanceQuery, type AttendanceContext } from './use-attendance';

export function OperationSummary({
  operation,
  timezone,
  events,
}: {
  operation: AttendanceCorrectionOperation;
  timezone: string;
  events?: {
    id: string;
    siteName: string;
    kind: AttendanceEventKind;
    effectiveAt: number | null;
  }[];
}) {
  const original =
    'eventId' in operation
      ? events?.find((e) => e.id === operation.eventId)
      : undefined;
  return (
    <div className="space-y-1 text-sm">
      <strong>{at('operation.' + operation.kind)}</strong>
      {operation.kind === 'add_event' && (
        <p>
          {at('before')}: {at('missingPunch')}
        </p>
      )}
      {original && (
        <p>
          {at('before')}: {at('kind.' + original.kind)} ·{' '}
          {timestamp(original.effectiveAt, timezone)} · {original.siteName}
        </p>
      )}
      {'occurredAt' in operation && (
        <p>
          {at('after')}: {at('kind.' + operation.eventKind)} ·{' '}
          {timestamp(operation.occurredAt, timezone)}
        </p>
      )}
      {'siteId' in operation && (
        <p>
          {at('siteId')}: {operation.siteId}
        </p>
      )}
      {'eventId' in operation && (
        <p className="text-muted-foreground text-xs break-all">
          {at('eventId')}: {operation.eventId}
        </p>
      )}
      {operation.kind === 'confirm_not_worked' && (
        <p>{attendanceDate(operation.businessDate)}</p>
      )}
    </div>
  );
}
export function OperationEditor({
  ctx,
  personId,
  date,
  timezone,
  operations,
  onAdd,
  onClose,
}: {
  ctx: AttendanceContext;
  personId: string;
  date: string;
  timezone: string;
  operations: AttendanceCorrectionOperation[];
  onAdd: (
    operation: AttendanceCorrectionOperation,
    original?: AttendanceEventSummary
  ) => void;
  onClose: () => void;
}) {
  const [kind, setKind] =
    useState<AttendanceCorrectionOperation['kind']>('add_event');
  const [eventKind, setEventKind] = useState<AttendanceEventKind>('clock_out');
  const [target, setTarget] = useState<AttendanceEventSummary | null>(null);
  const [siteId, setSiteId] = useState('');
  const [time, setTime] = useState(date + 'T17:00');
  const [newKey] = useState(() => crypto.randomUUID());
  const [sessionKey, setSessionKey] = useState('');
  const [page, setPage] = useState(1);
  const [sessionPage, setSessionPage] = useState(1);
  const [error, setError] = useState('');
  const params = {
    personId,
    month: date.slice(0, 7),
    businessDate: date,
    pageSize: '20',
  };
  const events = useAttendanceQuery<AttendancePage<AttendanceEventSummary>>(
    ctx,
    'events',
    { ...params, page: String(page) },
    kind !== 'add_event' && kind !== 'confirm_not_worked'
  );
  const sessions = useAttendanceQuery<AttendancePage<AttendanceSession>>(
    ctx,
    'sessions',
    { ...params, page: String(sessionPage) },
    kind === 'add_event'
  );
  const newSessions = [
    ...new Set(
      operations.filter((x) => x.kind === 'add_event').map((x) => x.sessionKey)
    ),
  ];
  const save = () => {
    setError('');
    if (kind === 'confirm_not_worked') {
      onAdd({ kind, businessDate: date });
      return;
    }
    if (kind === 'add_event' || kind === 'replace_event') {
      const occurredAt = fromLocalDateTime(time, timezone);
      if (
        !siteId ||
        !Number.isFinite(occurredAt) ||
        (kind === 'add_event' && !sessionKey)
      ) {
        setError(at('operationInvalid'));
        return;
      }
      if (kind === 'add_event') {
        onAdd({
          kind,
          clientRef: crypto.randomUUID(),
          sessionKey,
          eventKind,
          siteId,
          occurredAt,
        });
        return;
      }
      if (target) {
        onAdd(
          {
            kind,
            eventId: target.id,
            outcomeVersion: target.outcomeVersion,
            eventKind,
            siteId,
            occurredAt,
          },
          target
        );
        return;
      }
    } else if (target) {
      onAdd(
        {
          kind,
          eventId: target.id,
          outcomeVersion: target.outcomeVersion,
        },
        target
      );
      return;
    }
    setError(at('chooseEvent'));
  };
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h4 className="font-semibold">{at('addOperation')}</h4>
      <Field label={at('correctionType')}>
        <select
          className={selectClass}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as typeof kind);
            setTarget(null);
            setError('');
          }}
        >
          {[
            'add_event',
            'replace_event',
            'exclude_event',
            'accept_evidence',
            'confirm_not_worked',
          ].map((x) => (
            <option value={x} key={x}>
              {at('operation.' + x)}
            </option>
          ))}
        </select>
      </Field>
      {kind !== 'add_event' && kind !== 'confirm_not_worked' && (
        <QueryBody query={events}>
          {(data) => (
            <div className="space-y-2">
              <Field label={at('chooseEvent')}>
                <select
                  className={selectClass}
                  value={target?.id || ''}
                  onChange={(e) => {
                    const event = data.items.find(
                      (x) => x.id === e.target.value
                    );
                    if (event) {
                      setTarget(event);
                      setSiteId(event.siteId);
                      setEventKind(event.kind);
                      setTime(
                        localDateTime(
                          event.effectiveAt ??
                            event.deviceCapturedAt ??
                            event.receivedAt,
                          timezone
                        )
                      );
                    }
                  }}
                >
                  <option value="">{at('chooseEvent')}</option>
                  {target && !data.items.some((x) => x.id === target.id) && (
                    <option value={target.id}>
                      {at('kind.' + target.kind)} ·{' '}
                      {timestamp(target.effectiveAt, timezone)}
                    </option>
                  )}
                  {data.items
                    .filter((x) => x.canRequestCorrection)
                    .map((e) => (
                      <option value={e.id} key={e.id}>
                        {at('kind.' + e.kind)} ·{' '}
                        {timestamp(
                          e.effectiveAt ?? e.deviceCapturedAt ?? e.receivedAt,
                          timezone
                        )}{' '}
                        · {e.siteName}
                      </option>
                    ))}
                </select>
              </Field>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  {at('previous')}
                </Button>
                <Button
                  variant="outline"
                  type="button"
                  disabled={page * 20 >= data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {at('next')}
                </Button>
              </div>
            </div>
          )}
        </QueryBody>
      )}
      {kind === 'add_event' && (
        <QueryBody query={sessions}>
          {(data) => (
            <div className="space-y-2">
              <Field label={at('workPeriod')}>
                <select
                  className={selectClass}
                  value={sessionKey}
                  onChange={(e) => {
                    setSessionKey(e.target.value);
                    const selected = data.items.find(
                      (x) => x.sessionKey === e.target.value
                    );
                    if (selected) setSiteId(selected.siteId);
                  }}
                >
                  <option value="">{at('choosePeriod')}</option>
                  <option value={newKey}>{at('newPeriod')}</option>
                  {newSessions
                    .filter(
                      (key) => !data.items.some((x) => x.sessionKey === key)
                    )
                    .map((key, index) => (
                      <option key={key} value={key}>
                        {at('proposedPeriod')} {index + 1}
                      </option>
                    ))}
                  {sessionKey &&
                    sessionKey !== newKey &&
                    !newSessions.includes(sessionKey) &&
                    !data.items.some((x) => x.sessionKey === sessionKey) && (
                      <option value={sessionKey}>{at('selectedPeriod')}</option>
                    )}
                  {data.items.map((session) => (
                    <option value={session.sessionKey} key={session.id}>
                      {timestamp(session.startAt, timezone)} ·{' '}
                      {session.siteName} ·{' '}
                      {at('sessionStatus.' + session.status)}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  type="button"
                  disabled={sessionPage === 1}
                  onClick={() => setSessionPage(sessionPage - 1)}
                >
                  {at('previous')}
                </Button>
                <Button
                  variant="outline"
                  type="button"
                  disabled={sessionPage * 20 >= data.total}
                  onClick={() => setSessionPage(sessionPage + 1)}
                >
                  {at('next')}
                </Button>
              </div>
            </div>
          )}
        </QueryBody>
      )}
      {(kind === 'add_event' || kind === 'replace_event') && (
        <>
          <Field label={at('eventKind')}>
            <select
              className={selectClass}
              value={eventKind}
              onChange={(e) =>
                setEventKind(e.target.value as AttendanceEventKind)
              }
            >
              {['clock_in', 'break_start', 'break_end', 'clock_out'].map(
                (x) => (
                  <option key={x} value={x}>
                    {at('kind.' + x)}
                  </option>
                )
              )}
            </select>
          </Field>
          <Field label={at('proposedTime')} hint={timezone}>
            <Input
              type="datetime-local"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </Field>
          <SitePicker
            ctx={ctx}
            date={time.slice(0, 10) || date}
            personId={personId}
            value={siteId}
            onChange={(site) => setSiteId(site.id)}
          />
        </>
      )}
      <ErrorNotice error={error} />
      <div className="flex gap-3">
        <Button type="button" onClick={save}>
          {at('addToRequest')}
        </Button>
        <Button variant="outline" type="button" onClick={onClose}>
          {at('cancel')}
        </Button>
      </div>
    </section>
  );
}
