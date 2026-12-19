import { useRef, useState } from 'react';

import type {
  AttendanceConfiguration,
  AttendanceEventInput,
  AttendanceEventKind,
  AttendancePage,
  AttendanceRecordResult,
  AttendanceSite,
} from '@/config/hr/attendance';
import { Button } from '@/components/ui/button';

import {
  at,
  attendanceDate,
  Codes,
  Empty,
  ErrorNotice,
  localDateTime,
  Notice,
  panelClass,
  Summary,
  timestamp,
} from './common';
import { CaptureLocation, useBrowserLocation } from './location';
import { NearbySites } from './nearby-sites';
import {
  useAttendanceQuery,
  useAttendanceWrite,
  type AttendanceContext,
} from './use-attendance';
import { canSelectNearbySite, useNearbySites } from './use-nearby-sites';

function installationId() {
  try {
    const key = 'workpass.attendance.web-installation';
    const existing = localStorage.getItem(key);
    if (existing && /^[\da-f-]{36}$/i.test(existing)) return existing;
    const value = crypto.randomUUID();
    localStorage.setItem(key, value);
    return value;
  } catch {
    return crypto.randomUUID();
  }
}
export function AttendanceClock({
  ctx,
  configuration,
  onEvent,
  onDay,
}: {
  ctx: AttendanceContext;
  configuration: AttendanceConfiguration;
  onEvent: (id: string) => void;
  onDay: (date: string) => void;
}) {
  const [siteId, setSiteId] = useState('');
  const [receipt, setReceipt] = useState<AttendanceRecordResult | null>(null);
  const [pending, setPending] = useState<AttendanceEventInput | null>(null);
  const installation = useRef<string | null>(null);
  const capture = useBrowserLocation();
  const clock = configuration.openClock;
  const nearby = useNearbySites({
    ctx,
    personId: configuration.personId,
    location: capture.location,
    evidence: capture.evidence,
    enabled:
      !clock && configuration.canRecordOwn && configuration.manualEnabled,
  });
  const selectedNearby = nearby.ready
    ? nearby.query.data?.items.find((site) => site.id === siteId)
    : undefined;
  const selectedEligible =
    !!selectedNearby && canSelectNearbySite(selectedNearby, nearby.evidence);
  const date = localDateTime(
    configuration.serverNow,
    configuration.timezone
  ).slice(0, 10);
  const sites = useAttendanceQuery<AttendancePage<AttendanceSite>>(
    ctx,
    'sites',
    {
      businessDate: clock?.businessDate ?? date,
      id: clock?.siteId || '',
      page: '1',
      pageSize: '1',
    },
    !!configuration.personId && !!clock?.siteId
  );
  const write = useAttendanceWrite<AttendanceRecordResult>(ctx);
  const send = async (input: AttendanceEventInput) => {
    setReceipt(null);
    setPending(input);
    try {
      const result = await write.mutateAsync({
        action: 'event.record',
        data: { ...input },
      });
      setReceipt(result);
      setPending(null);
    } catch {
      /* retain the original payload for a safe retry */
    }
  };
  const record = (kind: AttendanceEventKind) => {
    if (!configuration.personId) return;
    const location = capture.evidence();
    if (
      kind === 'clock_in' &&
      (!selectedNearby || !canSelectNearbySite(selectedNearby, location))
    )
      return;
    installation.current ??= installationId();
    const selected = clock?.siteId || siteId;
    const fence = clock
      ? sites.data?.items.find((x) => x.id === selected)?.fence
      : selectedNearby?.fence;
    void send({
      clientEventId: crypto.randomUUID(),
      clientSessionId: clock?.clientSessionId ?? crypto.randomUUID(),
      expectedPersonId: configuration.personId,
      kind,
      siteId: selected,
      deviceCapturedAt: Date.now(),
      device: { installationId: installation.current, platform: 'web' },
      location,
      ...(clock
        ? { serverClockId: clock.id, expectedClockVersion: clock.version }
        : {}),
      ...(fence ? { fenceId: fence.id, fenceVersion: fence.version } : {}),
    });
  };
  if (!configuration.personId) return <Empty>{at('unbound')}</Empty>;
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">{at('today')}</h2>
      <Summary
        rows={[
          [
            at('clockState'),
            at(clock ? 'clockState.' + clock.breakState : 'clockState.off'),
          ],
          [at('timezone'), configuration.timezone],
          [
            at('startedAt'),
            timestamp(clock?.startedAt, configuration.timezone),
          ],
          ...(clock
            ? ([
                [at('site'), clock.siteName],
                [at('businessDate'), attendanceDate(clock.businessDate)],
              ] as [string, string][])
            : []),
        ]}
      />
      {!configuration.canRecordOwn || !configuration.manualEnabled ? (
        <Notice>{at('clockUnavailable')}</Notice>
      ) : (
        <>
          <CaptureLocation
            capture={capture}
            timezone={configuration.timezone}
            showReviewFallback={!!clock}
          />
          {!clock && (
            <NearbySites
              nearby={nearby}
              value={siteId}
              onChange={setSiteId}
              disabled={write.isPending || !!pending || capture.busy}
            />
          )}
          {clock && <ErrorNotice error={sites.error} />}
          <Notice>{at('manualClockHelp')}</Notice>
          <div className="flex flex-wrap gap-3">
            {(
              ['clock_in', 'break_start', 'break_end', 'clock_out'] as const
            ).map((kind) => {
              const allowed =
                kind === 'clock_in'
                  ? !clock && selectedEligible
                  : kind === 'break_start'
                    ? clock?.canStartBreak
                    : kind === 'break_end'
                      ? clock?.canEndBreak
                      : clock?.canClockOut;
              return (
                <Button
                  key={kind}
                  size="lg"
                  disabled={
                    !allowed ||
                    write.isPending ||
                    !!pending ||
                    capture.busy ||
                    sites.isFetching ||
                    !!sites.error
                  }
                  onClick={() => record(kind)}
                >
                  {at('kind.' + kind)}
                </Button>
              );
            })}
          </div>
          {pending && !write.isPending && (
            <div className="space-y-3">
              <Notice>{at('retrySameEvent')}</Notice>
              <Button onClick={() => void send(pending)}>{at('retry')}</Button>
            </div>
          )}
          <ErrorNotice error={write.error} />
        </>
      )}
      {receipt && (
        <div className="space-y-3 rounded-lg border p-4" role="status">
          <p className="font-semibold">
            {at('receipt.' + receipt.receipt.disposition)}
          </p>
          <p className="text-muted-foreground text-sm">
            {timestamp(receipt.receipt.receivedAt, configuration.timezone)}
          </p>
          <Codes codes={receipt.receipt.reasonCodes} />
          <Button
            variant="outline"
            onClick={() => onEvent(receipt.receipt.eventId)}
          >
            {at('viewEvent')}
          </Button>
        </div>
      )}
      <Button
        variant="outline"
        onClick={() => onDay(clock?.businessDate ?? date)}
      >
        {at('viewDayOrCorrect')}
      </Button>
    </section>
  );
}
