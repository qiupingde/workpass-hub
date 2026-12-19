import { useState } from 'react';

import type {
  RosterConfiguration,
  RosterDay,
  RosterSelectedSource,
  RosterSourceDetail,
} from '@/config/hr/roster';
import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { ScheduleDaySources } from '../holiday-observances/day-explanation';
import { PersonPicker } from '../scheduling-workspace/person-picker';
import {
  Field,
  intervalLabel,
  Label,
  Notice,
  panelClass,
  QueryBody,
  rt,
  st,
  Summary,
  validDate,
} from './common';
import { DayHistory } from './history';
import { SourceSummary } from './source-summary';
import {
  useRosterOperations,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

function SourceDetail({
  ctx,
  personId,
  date,
  source,
}: {
  ctx: RosterContext;
  personId: string;
  date: string;
  source: RosterSelectedSource;
}) {
  const query = useRosterQuery<RosterSourceDetail>(
    ctx,
    'source',
    {
      personId,
      businessDate: date,
      recordType: source.recordType,
      id: source.id,
    },
    source.canOpenRecord
  );
  return (
    <QueryBody query={query}>
      {(row) => (
        <article className={panelClass}>
          <h4 className="font-semibold">
            {configuredText(
              row.source.label,
              row.source.labelTranslations,
              getLocale()
            )}
          </h4>
          <Summary
            rows={[
              [rt('sourceKind'), rt('source.' + row.source.kind)],
              [rt('planRevision'), row.source.planRevision],
              [rt('shiftRevision'), row.source.shiftRevision],
              [
                rt('lifecycle'),
                <Label group="lifecycle" value={row.lifecycle} />,
              ],
            ]}
          />
          <p>
            {row.rule
              ? intervalLabel(row.rule.startMinute, row.rule.endMinute)
              : rt('target.unassigned')}
          </p>
          {row.reason && (
            <p>
              {rt('reason')}: {row.reason}
            </p>
          )}
          {row.publishedAt && (
            <p>
              {rt('publishedAt')}:{' '}
              {displayDateTime(
                new Date(row.publishedAt),
                intlLocale(getLocale())
              )}
            </p>
          )}
        </article>
      )}
    </QueryBody>
  );
}
function DayDetail({
  ctx,
  personId,
  date,
}: {
  ctx: RosterContext;
  personId: string;
  date: string;
}) {
  const ops = useRosterOperations(),
    [reason, setReason] = useState(''),
    [source, setSource] = useState<RosterSelectedSource | null>(null);
  const query = useRosterQuery<RosterDay>(ctx, 'day', {
    personId,
    businessDate: date,
  });
  return (
    <QueryBody query={query}>
      {(row) => (
        <section className="space-y-5">
          <article className={panelClass}>
            <h3 className="text-xl font-semibold">
              {row.personName} · {row.businessDate}
            </h3>
            <p>{row.timezone}</p>
            <ScheduleDaySources days={row.calendar} companyId={ctx.companyId} />
            <SourceSummary source={row.scheduleSource} />
            <p>{rt(row.dayControl.locked ? 'locked' : 'unlocked')}</p>
            {row.dayControl.reason && <p>{row.dayControl.reason}</p>}
            {row.dayControl.protectionCodes.map((code) => (
              <Notice key={code}>
                {rt('protection.' + code).startsWith('hr.roster.')
                  ? rt('protectedHelp')
                  : rt('protection.' + code)}
              </Notice>
            ))}
            {row.rule && (
              <>
                <p>
                  {st('dayType.' + row.rule.dayType)} ·{' '}
                  {intervalLabel(row.rule.startMinute, row.rule.endMinute)}
                </p>
                <p>
                  {st('fixedBreaks')}:{' '}
                  {row.rule.breaks
                    .map((b) => intervalLabel(b.startMinute, b.endMinute))
                    .join(' / ') || rt('none')}
                </p>
              </>
            )}
            <p>
              {rt('actualDates')}: {row.actualDates.join(' / ')}
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setSource(null);
                void query.refetch();
              }}
            >
              {rt('refresh')}
            </Button>
            {(row.dayControl.canLock || row.dayControl.canUnlock) && (
              <form
                className="space-y-3 border-t pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ops
                    .run({
                      action: row.dayControl.locked ? 'day.unlock' : 'day.lock',
                      data: {
                        personId: row.personId,
                        businessDate: row.businessDate,
                        version: row.dayControl.version,
                        reason: reason.trim(),
                      },
                    })
                    .then(() => setReason(''))
                    .catch(() => {});
                }}
              >
                <Notice>{rt('lockHelp')}</Notice>
                <Field label={rt('reason')}>
                  <Textarea
                    required
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
                <Button
                  type="submit"
                  disabled={ops.busy || ops.unresolved || !reason.trim()}
                >
                  {rt(row.dayControl.locked ? 'unlockDay' : 'lockDay')}
                </Button>
              </form>
            )}
          </article>
          <section className={panelClass}>
            <h3 className="font-semibold">{rt('sources')}</h3>
            {!row.candidates.length && <p>{rt('noSources')}</p>}
            {row.candidates.map((candidate) => (
              <div
                key={candidate.recordType + candidate.id}
                className="space-y-2 border-b py-3"
              >
                <p>
                  {rt('source.' + candidate.kind)} ·{' '}
                  {configuredText(
                    candidate.label,
                    candidate.labelTranslations,
                    getLocale()
                  )}{' '}
                  · v{candidate.shiftRevision ?? '—'}
                </p>
                {candidate.canOpenRecord ? (
                  <Button
                    variant="outline"
                    onClick={() => setSource(candidate)}
                  >
                    {rt('sourceDetails')}
                  </Button>
                ) : (
                  <p>{rt('contactHR')}</p>
                )}
              </div>
            ))}
          </section>
          {source && (
            <SourceDetail
              key={source.id + ':' + source.version}
              ctx={ctx}
              personId={personId}
              date={date}
              source={source}
            />
          )}{' '}
        </section>
      )}
    </QueryBody>
  );
}
export function DayPanel({
  ctx,
  configuration,
  initialPerson,
  initialDate,
}: {
  ctx: RosterContext;
  configuration: RosterConfiguration;
  initialPerson: string;
  initialDate: string;
}) {
  const [date, setDate] = useState(initialDate),
    [selected, setPerson] = useState(
      initialPerson || configuration.personId || ''
    );
  const personId = configuration.canReadTeam
    ? selected
    : configuration.personId || '';
  return (
    <section className="space-y-5">
      <div className="max-w-sm">
        <Field label={rt('businessDate')}>
          <Input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
      </div>
      {validDate(date) && configuration.canReadTeam && (
        <PersonPicker
          key={date.slice(0, 7)}
          ctx={ctx}
          month={date.slice(0, 7)}
          value={personId}
          onChange={setPerson}
        />
      )}{' '}
      {!validDate(date) ? (
        <Notice>{rt('validDate')}</Notice>
      ) : !personId ? (
        <Notice>
          {rt(configuration.canReadTeam ? 'choosePerson' : 'unbound')}
        </Notice>
      ) : (
        validDate(date) && (
          <div key={personId + ':' + date} className="space-y-5">
            <DayDetail ctx={ctx} personId={personId} date={date} />
            <DayHistory ctx={ctx} personId={personId} date={date} />
          </div>
        )
      )}
    </section>
  );
}
