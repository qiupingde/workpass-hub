import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import type { AttendanceConfiguration } from '@/config/hr/attendance';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { AttendanceClock } from './clock';
import {
  at,
  Empty,
  ErrorNotice,
  Field,
  localDateTime,
  QueryBody,
  validMonth,
} from './common';
import { CorrectionDetail, Corrections } from './corrections';
import { DayDetail, DayQueue, Days } from './days';
import { EventDetail, Events } from './events';
import { FacePolicyPanel } from './face-policy';
import { Fences } from './fences';
import { PersonPicker } from './person-picker';
import { EmployeeSiteAccessPanel } from './site-access';
import {
  attendanceQueryKey,
  useAttendanceQuery,
  type AttendanceContext,
} from './use-attendance';
import {
  invalidateAttendanceBoot,
  useAttendanceAuthority,
} from './use-site-access';

function Panels({
  ctx,
  configuration,
  canManageSiteAccess,
  authorityLocked,
}: {
  ctx: AttendanceContext;
  configuration: AttendanceConfiguration;
  canManageSiteAccess: boolean;
  authorityLocked: boolean;
}) {
  const qc = useQueryClient();
  const [tab, setTab] = useState(
    configuration.personId
      ? 'today'
      : configuration.canManageFences
        ? 'fences'
        : canManageSiteAccess
          ? 'siteAccess'
          : 'corrections'
  );
  const today = localDateTime(
    configuration.serverNow,
    configuration.timezone
  ).slice(0, 10);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [person, setPerson] = useState({
    id: configuration.personId || '',
    name: '',
  });
  const [eventId, setEventId] = useState('');
  const [correctionId, setCorrectionId] = useState('');
  const [date, setDate] = useState('');
  const [supersedesId, setSupersedesId] = useState<string | undefined>();
  const personId = configuration.canReadTeam
    ? person.id
    : configuration.personId || '';
  const tabs = [
    ...(configuration.personId ? ['today'] : []),
    ...(configuration.canRead ? ['events', 'days', 'anomalies'] : []),
    ...(configuration.canReadTeam ? ['dayQueue'] : []),
    ...(configuration.personId || configuration.canReviewCorrections
      ? ['corrections']
      : []),
    ...(configuration.canManageFences ? ['fences'] : []),
    ...(canManageSiteAccess ? ['siteAccess'] : []),
  ];
  const activeTab = tabs.includes(tab) ? tab : tabs[0];
  const openDay = (
    value: string,
    pid = personId,
    previousCorrection?: string
  ) => {
    setEventId('');
    setCorrectionId('');
    setDate(value);
    setSupersedesId(previousCorrection);
    setMonth(value.slice(0, 7));
    if (pid !== personId) setPerson({ id: pid, name: '' });
    setTab('days');
  };
  const clearDetail = () => {
    setEventId('');
    setCorrectionId('');
    setDate('');
    setSupersedesId(undefined);
  };
  if (!tabs.length) return <Empty>{at('unbound')}</Empty>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">
          {at('timezone')}: {configuration.timezone}
        </p>
        <Button
          variant="outline"
          onClick={() =>
            void Promise.all([
              qc.invalidateQueries({
                queryKey: ['attendance', ctx.userId, ctx.companyId],
              }),
              invalidateAttendanceBoot(qc, ctx),
            ])
          }
        >
          {at('refresh')}
        </Button>
      </div>
      <nav
        aria-label={at('title')}
        className="flex flex-wrap gap-2 border-b pb-4"
      >
        {tabs.map((value) => (
          <Button
            key={value}
            variant={activeTab === value ? 'default' : 'outline'}
            aria-current={activeTab === value ? 'page' : undefined}
            onClick={() => {
              setTab(value);
              clearDetail();
            }}
          >
            {at(value === 'siteAccess' ? 'sites.access_title' : value)}
          </Button>
        ))}
      </nav>
      {eventId ? (
        <EventDetail
          key={eventId}
          ctx={ctx}
          id={eventId}
          timezone={configuration.timezone}
          onClose={() => setEventId('')}
          onDay={openDay}
        />
      ) : correctionId ? (
        <CorrectionDetail
          key={correctionId}
          ctx={ctx}
          id={correctionId}
          timezone={configuration.timezone}
          onClose={() => setCorrectionId('')}
          onDay={openDay}
        />
      ) : (
        <>
          {activeTab === 'today' && (
            <AttendanceClock
              ctx={ctx}
              configuration={configuration}
              onEvent={setEventId}
              onDay={(value) => openDay(value, configuration.personId || '')}
            />
          )}
          {activeTab === 'dayQueue' && (
            <DayQueue
              ctx={ctx}
              initialDate={today}
              onDay={(value, pid) => openDay(value, pid)}
            />
          )}
          {activeTab === 'fences' && <Fences ctx={ctx} date={today} />}
          {activeTab === 'siteAccess' && canManageSiteAccess && (
            <div className="space-y-5">
              <FacePolicyPanel ctx={ctx} authorityLocked={authorityLocked} />
              <EmployeeSiteAccessPanel
                ctx={ctx}
                date={today}
                authorityLocked={authorityLocked}
              />
            </div>
          )}
          {activeTab === 'corrections' && (
            <Corrections
              ctx={ctx}
              canReview={configuration.canReviewCorrections}
              timezone={configuration.timezone}
              onDetail={setCorrectionId}
            />
          )}
          {['events', 'days', 'anomalies'].includes(activeTab) && (
            <>
              <div className="grid items-start gap-4 md:grid-cols-2">
                <Field label={at('month')}>
                  <Input
                    type="month"
                    value={month}
                    onChange={(e) => {
                      setMonth(e.target.value);
                      clearDetail();
                    }}
                  />
                </Field>
                {configuration.canReadTeam && validMonth(month) && (
                  <PersonPicker
                    key={month}
                    ctx={ctx}
                    month={month}
                    value={personId}
                    name={person.name}
                    onChange={(value) => {
                      setPerson(value);
                      clearDetail();
                    }}
                  />
                )}
              </div>
              {!validMonth(month) ? (
                <Empty>{at('validMonth')}</Empty>
              ) : !personId ? (
                <Empty>{at('choosePerson')}</Empty>
              ) : (
                <div key={personId + ':' + month + ':' + activeTab}>
                  {date ? (
                    <DayDetail
                      key={date}
                      ctx={ctx}
                      personId={personId}
                      date={date}
                      configuration={configuration}
                      onClose={() => setDate('')}
                      onEvent={setEventId}
                      onCorrection={setCorrectionId}
                      supersedesId={supersedesId}
                    />
                  ) : activeTab === 'events' ? (
                    <Events
                      ctx={ctx}
                      personId={personId}
                      month={month}
                      timezone={configuration.timezone}
                      onEvent={setEventId}
                    />
                  ) : (
                    <Days
                      ctx={ctx}
                      personId={personId}
                      month={month}
                      anomalies={activeTab === 'anomalies'}
                      onDay={openDay}
                    />
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
export function CompanyAttendance({
  ctx,
  canManageSiteAccess = false,
  authorityLocked = false,
}: {
  ctx: AttendanceContext;
  canManageSiteAccess?: boolean;
  authorityLocked?: boolean;
}) {
  const configuration = useAttendanceQuery<AttendanceConfiguration>(
    ctx,
    'configuration'
  );
  const state = useAttendanceAuthority(
    configuration,
    attendanceQueryKey(ctx, 'configuration')
  );
  const data = state.keepData ? configuration.data : undefined;
  const locked = authorityLocked || state.locked;
  return (
    <div className="space-y-4" aria-busy={configuration.isFetching}>
      {data && configuration.isFetching && <p role="status">{at('loading')}</p>}
      {data && configuration.error && (
        <div className="space-y-3">
          <ErrorNotice error={configuration.error} />
          <Button
            variant="outline"
            disabled={configuration.isFetching}
            onClick={() => void configuration.refetch()}
          >
            {at('refresh')}
          </Button>
        </div>
      )}
      {data ? (
        <fieldset disabled={locked} className="min-w-0">
          <Panels
            key={[
              data.personId ?? '',
              data.canRead,
              data.canReadTeam,
              data.canManageFences,
              data.canReviewCorrections,
              data.canCreatePlaceholders,
              data.canCreateDrafts,
              data.canRecordOwn,
              canManageSiteAccess,
            ].join(':')}
            ctx={ctx}
            configuration={data}
            canManageSiteAccess={canManageSiteAccess}
            authorityLocked={locked}
          />
        </fieldset>
      ) : (
        <QueryBody query={configuration}>{() => null}</QueryBody>
      )}
    </div>
  );
}
