import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { Link } from '@/core/i18n/navigation';
import type {
  PlanningConfiguration,
  PlanningForecast,
  PlanningIssue,
  PlanningPage,
  PlanningPublishedRun,
  PlanningPublishedRunSummary,
} from '@/config/hr/roster-planning';
import type { SchedulePage, SchedulePerson } from '@/config/hr/scheduling';
import { intlLocale } from '@/config/locale';
import { apiGet } from '@/lib/api-client';
import { displayDateTime } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { ScheduleDaySources } from '../holiday-observances/day-explanation';
import {
  ErrorNotice,
  Field,
  Label,
  Minutes,
  Notice,
  Pager,
  pt,
  QueryBody,
  rangeDays,
  Section,
  selectClass,
  Summary,
} from './common';
import { CandidatePicker, RecordPicker } from './pickers';
import { ProfileSummary } from './profiles';
import { Choices } from './solution';
import { usePlanningQuery, type PlanningContext } from './use-planning';
import { planningMonths } from './validation';

export function Issues({ items }: { items: PlanningIssue[] }) {
  return (
    <div className="space-y-2">
      {items.map((i, n) => (
        <article
          key={n}
          className={
            'rounded border p-3 text-sm ' +
            (i.severity === 'error'
              ? 'border-destructive text-destructive'
              : '')
          }
        >
          <p>{i.message}</p>
          <p className="text-muted-foreground break-all">
            {[
              i.businessDate,
              i.personId && pt('personReference') + ': ' + i.personId,
              i.demandId && pt('demandReference') + ': ' + i.demandId,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </article>
      ))}
    </div>
  );
}
export function ForecastResult({
  data,
  companyId,
}: {
  data: PlanningForecast;
  companyId?: string;
}) {
  return (
    <div className="space-y-5">
      <Notice>
        {pt(data.snapshot ? 'savedForecast' : 'currentForecast')} ·{' '}
        {data.sourceCurrent === null
          ? pt('freshnessUnknown')
          : pt(data.sourceCurrent ? 'sourceCurrent' : 'savedSourceChanged')}
      </Notice>
      <Summary
        rows={[
          [pt('person'), data.personName],
          [pt('period'), data.startOn + ' – ' + data.endOn],
          [pt('plannedNetMinutes'), <Minutes value={data.plannedNetMinutes} />],
          [pt('timezone'), data.timezone],
        ]}
      />
      <Notice>{pt('planBasisHelp')}</Notice>
      <div className="overflow-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="p-2 text-left">{pt('window')}</th>
              <th>{pt('period')}</th>
              <th>{pt('plannedNetMinutes')}</th>
              <th>{pt('limit')}</th>
              <th>{pt('overBy')}</th>
              <th>{pt('completeness')}</th>
            </tr>
          </thead>
          <tbody>
            {data.windows.map((w, i) => (
              <tr key={i} className="border-t">
                <td className="p-2">
                  <Label group="window" value={w.window} />
                </td>
                <td>
                  {w.startOn} – {w.endOn}
                </td>
                <td className="text-center">
                  <Minutes value={w.plannedNetMinutes} />
                </td>
                <td className="text-center">
                  {w.maximumNetMinutes === null ? (
                    pt('disabledLimit')
                  ) : (
                    <Minutes value={w.maximumNetMinutes} />
                  )}
                </td>
                <td className="text-center">
                  <Minutes value={w.overByMinutes} />
                </td>
                <td className="text-center">
                  {pt(w.complete ? 'complete' : 'incomplete')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary className="cursor-pointer font-medium">
          {pt('dailyBreakdown')}
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {data.days.map((d) => (
            <div key={d.date} className="rounded border p-3 text-sm">
              <strong>{d.date}</strong>
              <p>
                <Minutes value={d.plannedNetMinutes} /> ·{' '}
                <Label group="forecastStatus" value={d.status} />
              </p>
              {d.issueCodes.length > 0 && <p>{pt('dayHasIssues')}</p>}
              <ScheduleDaySources
                days={d.calendar ? [d.calendar] : undefined}
                companyId={companyId}
                saved={data.snapshot}
              />
            </div>
          ))}
        </div>
      </details>
      <section className="space-y-3 rounded-lg border p-4">
        <h3 className="font-semibold">{pt('actualReference')}</h3>
        <Notice>{pt('actualSeparateHelp')}</Notice>
        <p className="text-xs">
          {pt('actualObservedAt')}:{' '}
          {displayDateTime(
            new Date(data.actualUsage.observedAt),
            intlLocale(getLocale())
          )}
        </p>
        {data.actualUsage.status !== 'available' ? (
          <p>{pt('actualStatus.' + data.actualUsage.status)}</p>
        ) : (
          <>
            <p>
              {pt('policyRevision')}: {data.actualUsage.policyRevision ?? '—'} ·{' '}
              <Label
                group="stage"
                value={data.actualUsage.enforcementStage ?? 'unknown'}
              />
            </p>
            <p>
              {pt('countedStatuses')}:{' '}
              {data.actualUsage.countedStatuses
                .map((s) => pt('status.' + s))
                .join(' / ')}
            </p>
            <div className="overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th>{pt('window')}</th>
                    <th>{pt('metric')}</th>
                    <th>{pt('period')}</th>
                    <th>{pt('actualMinutes')}</th>
                    <th>{pt('limit')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.actualUsage.windows.map((w, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2">
                        <Label group="window" value={w.window} />
                      </td>
                      <td>
                        <Label group="metric" value={w.metric} />
                      </td>
                      <td>
                        {w.startOn} – {w.endOn}
                      </td>
                      <td>
                        <Minutes value={w.actualMinutes} />
                      </td>
                      <td>
                        <Minutes value={w.maximumMinutes} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      <Issues items={data.issues} />
    </div>
  );
}
export function RunForecast({
  ctx,
  id,
  personId,
}: {
  ctx: PlanningContext;
  id: string;
  personId: string;
}) {
  const q = usePlanningQuery<PlanningForecast>(
    ctx,
    'runForecast',
    { id, personId },
    !!personId
  );
  return !personId ? null : (
    <QueryBody query={q}>
      {(d) => <ForecastResult data={d} companyId={ctx.companyId} />}
    </QueryBody>
  );
}
export function ForecastWorkspace({
  ctx,
  config,
  initialId = '',
  initialPerson = '',
  onOpen,
}: {
  ctx: PlanningContext;
  config: PlanningConfiguration;
  initialId?: string;
  initialPerson?: string;
  onOpen: (id: string, personId: string) => void;
}) {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [startOn, setStart] = useState(date),
    [endOn, setEnd] = useState(date),
    [personId, setPerson] = useState(
      (config.canManage || config.canReadTeam ? initialPerson : '') ||
        config.personId ||
        ''
    ),
    [applied, setApplied] = useState<{
      startOn: string;
      endOn: string;
      personId: string;
    } | null>(null),
    [profileId, setProfile] = useState(''),
    [appliedProfile, setAppliedProfile] = useState(''),
    [page, setPage] = useState(1),
    [id, setId] = useState(initialId),
    [error, setError] = useState('');
  const current = usePlanningQuery<PlanningForecast>(
    ctx,
    'forecast',
    {
      ...(applied ?? {}),
      ...(appliedProfile ? { profileId: appliedProfile } : {}),
    },
    !!applied
  );
  const published = usePlanningQuery<PlanningPage<PlanningPublishedRunSummary>>(
    ctx,
    'publishedRuns',
    { ...(applied ?? {}), page: String(page), pageSize: '10' },
    !!applied
  );
  const detail = usePlanningQuery<PlanningPublishedRun>(
    ctx,
    'publishedRun',
    { id, personId },
    !!id && !!personId
  );
  const clearSelection = () => {
    setId('');
    setApplied(null);
    onOpen('', '');
  };
  return (
    <Section title={pt('forecast')}>
      <Notice>{pt('readProjectionHelp')}</Notice>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={pt('startOn')}>
          <Input
            type="date"
            value={startOn}
            onChange={(e) => {
              setStart(e.target.value);
              clearSelection();
            }}
          />
        </Field>
        <Field label={pt('endOn')}>
          <Input
            type="date"
            value={endOn}
            onChange={(e) => {
              setEnd(e.target.value);
              clearSelection();
            }}
          />
        </Field>
      </div>
      {config.canManage ? (
        <CandidatePicker
          key={startOn + endOn}
          ctx={ctx}
          startOn={startOn}
          endOn={endOn}
          single
          value={{ mode: 'explicit', personIds: personId ? [personId] : [] }}
          onChange={(v) => {
            setPerson(v.personIds?.[0] ?? '');
            clearSelection();
          }}
        />
      ) : config.canReadTeam ? (
        <TeamPersonPicker
          ctx={ctx}
          startOn={startOn}
          endOn={endOn}
          value={personId}
          onChange={(v) => {
            setPerson(v);
            clearSelection();
          }}
        />
      ) : !personId ? (
        <Notice>{pt('unbound')}</Notice>
      ) : null}
      {config.canManage && (
        <RecordPicker
          ctx={ctx}
          view="profiles"
          params={{ status: 'published' }}
          value={profileId ? [profileId] : []}
          label={pt('forecastProfile')}
          onChange={(ids) => {
            setProfile(ids[0] ?? '');
            clearSelection();
          }}
        />
      )}
      {config.canManage && profileId && (
        <Button
          variant="ghost"
          onClick={() => {
            setProfile('');
            clearSelection();
          }}
        >
          {pt('clearForecastProfile')}
        </Button>
      )}
      <Button
        disabled={!personId}
        onClick={() => {
          if (rangeDays(startOn, endOn) < 1 || rangeDays(startOn, endOn) > 31) {
            setError(pt('chooseDates'));
            return;
          }
          setError('');
          setApplied({ startOn, endOn, personId });
          setAppliedProfile(config.canManage ? profileId : '');
          setPage(1);
          setId('');
          onOpen('', personId);
        }}
      >
        {pt('readForecast')}
      </Button>
      <ErrorNotice error={error} />
      {id ? (
        <>
          <Button
            variant="outline"
            onClick={() => {
              setId('');
              onOpen('', personId);
            }}
          >
            {pt('backToHistory')}
          </Button>
          <QueryBody query={detail}>
            {(d) => (
              <div className="space-y-5">
                <h3 className="text-xl font-semibold">{d.name}</h3>
                <Notice>{pt('publishedSnapshotHelp')}</Notice>
                {d.profileReference && (
                  <ProfileSummary
                    name={d.profileReference.name}
                    revision={d.profileReference.revision}
                    definition={d.profileReference.definition}
                  />
                )}
                <Choices items={d.choices} ctx={ctx} published />
                <ForecastResult data={d.forecast} companyId={ctx.companyId} />
                {d.canOpenPlan && (
                  <Link
                    className={buttonVariants({ variant: 'outline' })}
                    href={
                      '/hr-roster?' +
                      new URLSearchParams({
                        companyId: ctx.companyId,
                        planId: d.planId,
                      })
                    }
                  >
                    {pt('openPublishedPlan')}
                  </Link>
                )}
              </div>
            )}
          </QueryBody>
        </>
      ) : (
        <>
          {applied && (
            <QueryBody query={current}>
              {(d) => <ForecastResult data={d} companyId={ctx.companyId} />}
            </QueryBody>
          )}
          {applied && (
            <section className="space-y-3">
              <h3 className="text-lg font-semibold">
                {pt('publishedHistory')}
              </h3>
              <QueryBody query={published}>
                {(d) => (
                  <>
                    {d.items.map((r) => (
                      <article
                        key={r.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded border p-4"
                      >
                        <div>
                          <strong>{r.name}</strong>
                          <p>
                            {r.startOn} – {r.endOn}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          onClick={() => {
                            setId(r.id);
                            onOpen(r.id, personId);
                          }}
                        >
                          {pt('open')}
                        </Button>
                      </article>
                    ))}
                    {!d.items.length && <Notice>{pt('empty')}</Notice>}
                    <Pager
                      page={page}
                      pageSize={10}
                      total={d.total}
                      onPage={setPage}
                    />
                  </>
                )}
              </QueryBody>
            </section>
          )}
        </>
      )}
    </Section>
  );
}
function TeamPersonPicker({
  ctx,
  startOn,
  endOn,
  value,
  onChange,
}: {
  ctx: PlanningContext;
  startOn: string;
  endOn: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const months = planningMonths(startOn, endOn),
    [monthChoice, setMonth] = useState(''),
    [page, setPage] = useState(1),
    month = months.includes(monthChoice) ? monthChoice : (months[0] ?? '');
  const q = useQuery({
    queryKey: [
      'roster-planning',
      ctx.userId,
      ctx.companyId,
      'teamPeople',
      month,
      page,
    ],
    queryFn: ({ signal }) =>
      apiGet<SchedulePage<SchedulePerson>>(
        '/api/hr/scheduling?' +
          new URLSearchParams({
            companyId: ctx.companyId,
            view: 'people',
            month,
            page: String(page),
            pageSize: '20',
          }),
        { signal }
      ),
    enabled: rangeDays(startOn, endOn) > 0 && rangeDays(startOn, endOn) <= 31,
    retry: false,
    gcTime: 0,
  });
  return (
    <section className="space-y-3 rounded border p-4">
      <Field label={pt('candidateMonth')}>
        <select
          className={selectClass}
          value={month}
          onChange={(e) => {
            setMonth(e.target.value);
            setPage(1);
          }}
        >
          {months.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </Field>
      <Notice>{pt('teamPickerHelp')}</Notice>
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="flex flex-wrap gap-2">
              {d.items.map((p) => (
                <Button
                  type="button"
                  key={p.id}
                  variant={value === p.id ? 'default' : 'outline'}
                  onClick={() => onChange(p.id)}
                >
                  {p.name} · {p.personCode}
                </Button>
              ))}
            </div>
            <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </section>
  );
}
