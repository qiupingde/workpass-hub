import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import type { AttendanceCalculation } from '@/config/hr/attendance';
import type { ScheduleMinuteBuckets } from '@/config/hr/scheduling';
import { apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { ScheduleDaySources } from '../holiday-observances/day-explanation';
import { Minutes, st } from '../scheduling-workspace/common';
import { WorkLimitButton } from '../work-limits/gateway';
import {
  at,
  attendanceDate,
  Codes,
  ErrorNotice,
  Notice,
  panelClass,
  QueryBody,
  Summary,
  Toggle,
} from './common';
import { AttendanceTimeDetail } from './time-detail';
import {
  useAttendanceQuery,
  useAttendanceWrite,
  type AttendanceContext,
} from './use-attendance';

const buckets: (keyof ScheduleMinuteBuckets)[] = [
  'normalMinutes',
  'earlyOvertimeMinutes',
  'lateOvertimeMinutes',
  'restDayMinutes',
  'publicHolidayMinutes',
  'nonWorkingDayMinutes',
  'unconfirmedEarlyMinutes',
  'unconfirmedLateMinutes',
  'breakMinutes',
  'leaveOverlapMinutes',
  'lateArrivalMinutes',
  'earlyDepartureMinutes',
];
function Result({
  result,
  onEvent,
  companyId,
  saved,
}: {
  result: AttendanceCalculation;
  onEvent: (id: string) => void;
  companyId: string;
  saved: boolean;
}) {
  return (
    <div className="space-y-4">
      <p className="font-semibold">
        {at('calculationStatus.' + result.status)}
      </p>
      <Notice>{at('actualCalculationHelp')}</Notice>
      <Summary
        rows={[
          [at('person'), result.personName],
          [at('businessDate'), attendanceDate(result.businessDate)],
          [at('elapsedMinutes'), <Minutes value={result.elapsedMinutes} />],
          [
            at('shiftVersion'),
            result.shift
              ? `${result.shift.definition.name} v${result.source.shiftRevision}`
              : at('unconfigured'),
          ],
          [at('calendarVersion'), result.source.calendarVersion],
          [at('correctionCount'), result.correctionIds.length],
        ]}
      />
      <Codes codes={[...result.blockers, ...result.warnings]} />
      <ScheduleDaySources
        days={result.calendar}
        companyId={companyId}
        saved={saved}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(
          [
            'plannedMinutes',
            'expectedMinutes',
            'observedMinutes',
            'netObservedMinutes',
            'roundingDeltaMinutes',
          ] as const
        ).map((key) => (
          <div key={key} className="bg-muted/40 rounded-lg p-4">
            <p className="text-muted-foreground text-sm">{st(key)}</p>
            <p className="mt-2 font-semibold">
              <Minutes value={result[key]} />
            </p>
          </div>
        ))}
      </div>
      {result.rawBuckets && result.buckets && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="pb-3 text-left font-medium">
              {st('bucketComparison')}
            </caption>
            <thead>
              <tr className="border-b text-left">
                <th className="p-2">{st('bucket')}</th>
                <th className="p-2">{st('rawMinutes')}</th>
                <th className="p-2">{at('roundedMinutes')}</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((key) => (
                <tr className="border-b" key={key}>
                  <th className="p-2 text-left font-normal">
                    {st('bucket.' + key)}
                  </th>
                  <td className="p-2">
                    <Minutes value={result.rawBuckets![key]} />
                  </td>
                  <td className="p-2">
                    <Minutes value={result.buckets![key]} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details>
        <summary className="cursor-pointer font-medium">
          {at('calculationExplanation')}
        </summary>
        <ol className="mt-3 space-y-2">
          {result.trace.map((row, index) => (
            <li key={index} className="bg-muted/40 rounded-lg p-3 text-sm">
              <Codes codes={[row.code]} />
              {row.date && <span>{attendanceDate(row.date)} · </span>}
              {row.minutes !== undefined && <Minutes value={row.minutes} />}
            </li>
          ))}
        </ol>
      </details>
      <details>
        <summary className="cursor-pointer font-medium">
          {at('sourceEvents')} · {result.eventIds.length}
        </summary>
        <div className="mt-3 flex flex-wrap gap-2">
          {result.eventIds.map((id, index) => (
            <Button
              key={id}
              variant="outline"
              size="sm"
              onClick={() => onEvent(id)}
            >
              {at('viewEvent')} {index + 1}
            </Button>
          ))}
        </div>
      </details>
    </div>
  );
}
export function Calculation({
  ctx,
  personId,
  date,
  latestId,
  onEvent,
}: {
  ctx: AttendanceContext;
  personId: string;
  date: string;
  latestId: string | null;
  onEvent: (id: string) => void;
}) {
  const [early, setEarly] = useState(false);
  const [late, setLate] = useState(false);
  const [requested, setRequested] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [timeId, setTimeId] = useState('');
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const params = {
    personId,
    businessDate: date,
    earlyOvertimeConfirmed: early,
    lateOvertimeConfirmed: late,
  };
  const preview = useQuery({
    queryKey: [
      'attendance',
      ctx.userId,
      ctx.companyId,
      'calculation-preview',
      params,
    ],
    queryFn: () =>
      apiPost<AttendanceCalculation>('/api/hr/attendance', {
        companyId: ctx.companyId,
        action: 'calculation.preview',
        data: params,
      }),
    enabled: requested && !savedId,
    gcTime: 0,
    retry: false,
  });
  const saved = useAttendanceQuery<AttendanceCalculation>(
    ctx,
    'calculation',
    { id: savedId || '' },
    !!savedId
  );
  const write = useAttendanceWrite<{ id?: string; ids?: string[] }>(ctx);
  const query = savedId ? saved : preview;
  const change = (setter: (v: boolean) => void, value: boolean) => {
    setter(value);
    setRequested(false);
    setSavedId(null);
    setDraftIds([]);
  };
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold">{at('calculation')}</h3>
      <div className="flex flex-wrap gap-5">
        <Toggle
          checked={early}
          onChange={(v) => change(setEarly, v)}
          label={at('confirmEarly')}
          disabled={write.isPending}
        />
        <Toggle
          checked={late}
          onChange={(v) => change(setLate, v)}
          label={at('confirmLate')}
          disabled={write.isPending}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={write.isPending}
          onClick={() => {
            setSavedId(null);
            setRequested(true);
            if (requested) void preview.refetch();
          }}
        >
          {at('calculate')}
        </Button>
        {latestId && (
          <Button
            variant="outline"
            disabled={write.isPending}
            onClick={() => {
              setSavedId(latestId);
              setRequested(false);
            }}
          >
            {at('latestCalculation')}
          </Button>
        )}
      </div>
      <ErrorNotice error={write.error} />
      {(requested || savedId) && (
        <QueryBody query={query}>
          {(result) => (
            <>
              {savedId && (
                <Notice>
                  {at(
                    result.sourceCurrent === true
                      ? 'savedSourceCurrent'
                      : result.sourceCurrent === false
                        ? 'savedSourceChanged'
                        : 'savedCalculationHelp'
                  )}
                </Notice>
              )}
              <Result
                result={result}
                onEvent={onEvent}
                companyId={ctx.companyId}
                saved={!!savedId}
              />
              {savedId && (
                <Summary
                  rows={[
                    [
                      at('confirmEarly'),
                      at(result.earlyOvertimeConfirmed ? 'yes' : 'no'),
                    ],
                    [
                      at('confirmLate'),
                      at(result.lateOvertimeConfirmed ? 'yes' : 'no'),
                    ],
                  ]}
                />
              )}
              <div className="mt-5 flex flex-wrap gap-3">
                {!savedId && result.canSave && result.status === 'ready' && (
                  <Button
                    disabled={write.isPending}
                    onClick={() => {
                      void write
                        .mutateAsync({
                          action: 'calculation.save',
                          data: {
                            ...params,
                            expectedFingerprint: result.sourceFingerprint,
                          },
                        })
                        .then((value) => {
                          if (value.id) setSavedId(value.id);
                        })
                        .catch(() => {});
                    }}
                  >
                    {at('saveCalculation')}
                  </Button>
                )}
                {savedId &&
                  result.canCreateDrafts &&
                  result.status === 'ready' && (
                    <WorkLimitButton
                      companyId={ctx.companyId}
                      operation={{
                        action: 'attendance.drafts.create',
                        data: {
                          calculationId: savedId,
                          expectedFingerprint: result.sourceFingerprint,
                        },
                      }}
                    />
                  )}
                {savedId &&
                  result.canCreateDrafts &&
                  result.status === 'ready' && (
                    <Button
                      disabled={write.isPending}
                      onClick={() => {
                        void write
                          .mutateAsync({
                            action: 'drafts.create',
                            data: {
                              calculationId: savedId,
                              expectedFingerprint: result.sourceFingerprint,
                            },
                          })
                          .then((value) => setDraftIds(value.ids || []))
                          .catch(() => {});
                      }}
                    >
                      {at('createDrafts')}
                    </Button>
                  )}
              </div>
              {result.existingTimesheets.length > 0 && (
                <div className="mt-4 space-y-2">
                  <h4 className="font-medium">{at('existingTimesheets')}</h4>
                  {result.existingTimesheets.map((row) => (
                    <Button
                      className="mr-2"
                      key={row.id}
                      variant="outline"
                      onClick={() => setTimeId(row.id)}
                    >
                      {attendanceDate(row.date)} · {at('status.' + row.status)}
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
        </QueryBody>
      )}
      {draftIds.length > 0 && (
        <div role="status" className="space-y-3">
          <p>{at('draftsCreated')}</p>
          {draftIds.map((id, index) => (
            <Button
              key={id}
              className="mr-2"
              variant="outline"
              onClick={() => setTimeId(id)}
            >
              {at('viewDraft')} {index + 1}
            </Button>
          ))}
        </div>
      )}
      {timeId && (
        <AttendanceTimeDetail
          key={timeId}
          ctx={ctx}
          id={timeId}
          onClose={() => setTimeId('')}
        />
      )}
    </section>
  );
}
