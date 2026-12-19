import { useState } from 'react';

import type {
  RosterConfiguration,
  RosterExclusions,
  RosterPlan,
  RosterSelection,
  RosterSourceKind,
  RosterTarget,
} from '@/config/hr/roster';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { today } from '../workspace/helpers';
import {
  Field,
  Notice,
  panelClass,
  rangeDays,
  rt,
  selectClass,
  st,
  Toggle,
} from './common';
import { CandidatePicker, SourcePicker } from './pickers';
import { TargetEditor, targetValid } from './target-editor';
import {
  useRosterOperations,
  type RosterContext,
  type RosterDraftCommand,
} from './use-roster';

export function PlanCreate({
  ctx,
  configuration,
  onCreated,
  withdraw,
}: {
  ctx: RosterContext;
  configuration: RosterConfiguration;
  onCreated: (id: string) => void;
  withdraw?: RosterPlan;
}) {
  const ops = useRosterOperations();
  const [kind, setKind] = useState<'apply' | 'copy' | 'withdraw'>(
      withdraw ? 'withdraw' : 'apply'
    ),
    [name, setName] = useState(''),
    [sourceKind, setSourceKind] = useState<RosterSourceKind>(
      withdraw?.sourceKind || 'person'
    ),
    [sourceId, setSource] = useState(withdraw?.sourceId || ''),
    [startOn, setStart] = useState(withdraw?.startOn || today()),
    [endOn, setEnd] = useState(withdraw?.endOn || today()),
    [selection, setSelection] = useState<RosterSelection>({
      mode: 'explicit',
      personIds: [],
    }),
    [target, setTarget] = useState<RosterTarget>({
      kind: 'shift',
      shiftId: '',
    }),
    [reason, setReason] = useState(''),
    [exclusions, setExclusions] = useState<RosterExclusions>({
      dates: [],
      weekdays: [],
      locked: false,
    }),
    [excludeDate, setExcludeDate] = useState(''),
    [copyMode, setCopyMode] = useState<'weekly_rule' | 'day_pattern'>(
      'weekly_rule'
    ),
    [sourceStart, setSourceStart] = useState(today()),
    [sourceEnd, setSourceEnd] = useState(today()),
    [missing, setMissing] = useState<'exclude' | 'explicit_unassigned'>(
      'exclude'
    );
  const days = rangeDays(startOn, endOn),
    selected =
      selection.mode === 'all_matching' || !!selection.personIds?.length;
  const valid =
    days > 0 &&
    days <= configuration.limits.maxRangeDays &&
    selected &&
    (!!withdraw || !['team', 'site'].includes(sourceKind) || !!sourceId) &&
    (kind !== 'apply' || targetValid(target)) &&
    (kind !== 'copy' ||
      (rangeDays(sourceStart, sourceEnd) > 0 &&
        rangeDays(sourceStart, sourceEnd) <=
          configuration.limits.maxRangeDays));
  const clear = () => setSelection({ mode: 'explicit', personIds: [] });
  const save = () => {
    if (!valid) return;
    const shared = {
      name: name.trim(),
      startOn,
      endOn,
      selection,
      exclusions,
      reason: reason.trim(),
    };
    let command: RosterDraftCommand;
    if (kind === 'withdraw' && withdraw)
      command = {
        action: 'plan.withdraw',
        data: { ...shared, sourcePlanId: withdraw.id },
      };
    else if (kind === 'copy')
      command = {
        action: 'plan.copy',
        data: {
          ...shared,
          sourceKind,
          sourceId: sourceId || null,
          sourceStartOn: sourceStart,
          sourceEndOn: sourceEnd,
          mode: copyMode,
          missingSource: missing,
        },
      };
    else
      command = {
        action: 'plan.create',
        data: {
          ...shared,
          sourceKind,
          sourceId: sourceId || null,
          template: target,
        },
      };
    void ops
      .run(command)
      .then((value) => onCreated(value.id))
      .catch(() => {});
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="space-y-5"
    >
      <fieldset disabled={ops.busy || ops.unresolved} className="space-y-5">
        <Notice>{rt(withdraw ? 'withdrawHelp' : 'newPlanHelp')}</Notice>
        <section className={panelClass}>
          <h2 className="font-semibold">
            {rt(withdraw ? 'withdrawPlan' : 'newPlan')}
          </h2>
          {!withdraw && (
            <Field label={rt('operation')}>
              <select
                className={selectClass}
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                <option value="apply">{rt('kind.apply')}</option>
                <option value="copy">{rt('kind.copy')}</option>
              </select>
            </Field>
          )}
          <Field label={rt('name')}>
            <Input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label={rt('sourceKind')}>
            <select
              className={selectClass}
              value={sourceKind}
              disabled={!!withdraw}
              onChange={(e) => {
                setSourceKind(e.target.value as RosterSourceKind);
                setSource('');
                setTarget({ kind: 'shift', shiftId: '' });
                clear();
              }}
            >
              {configuration.priorityOrder.map((v) => (
                <option key={v} value={v}>
                  {rt('source.' + v)}
                </option>
              ))}
            </select>
          </Field>
          {['team', 'site'].includes(sourceKind) && !withdraw && (
            <SourcePicker
              key={sourceKind}
              ctx={ctx}
              kind={sourceKind as 'team' | 'site'}
              value={sourceId}
              onChange={(id) => {
                setSource(id);
                clear();
              }}
            />
          )}
          {withdraw && (
            <p>
              {configuredText(
                withdraw.sourceLabel,
                withdraw.sourceLabelTranslations,
                getLocale()
              )}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={rt('startOn')}>
              <Input
                type="date"
                required
                value={startOn}
                onChange={(e) => {
                  setStart(e.target.value);
                  clear();
                }}
              />
            </Field>
            <Field label={rt('endOn')}>
              <Input
                type="date"
                required
                min={startOn}
                value={endOn}
                onChange={(e) => {
                  setEnd(e.target.value);
                  clear();
                }}
              />
            </Field>
          </div>
          <Notice>
            {rt('budgetHelp')} {configuration.limits.maxPeople} {rt('people')} /{' '}
            {configuration.limits.maxPersonDays} {rt('personDays')} /{' '}
            {configuration.limits.maxRangeDays} {rt('days')}. {rt('targetDays')}
            : {Math.max(0, days)}
            {selection.mode === 'explicit' && (
              <>
                {' '}
                · {rt('upperBoundPersonDays')}:{' '}
                {(selection.personIds?.length || 0) * Math.max(0, days)}
              </>
            )}
          </Notice>
        </section>
        <CandidatePicker
          key={[sourceKind, sourceId, startOn, endOn].join(':')}
          ctx={ctx}
          kind={sourceKind}
          sourceId={sourceId}
          sourcePlanId={withdraw?.id}
          startOn={startOn}
          endOn={endOn}
          value={selection}
          onChange={setSelection}
          maxPeople={configuration.limits.maxPeople}
        />
        <section className={panelClass}>
          <h3 className="font-semibold">{rt('exclusions')}</h3>
          <div className="flex flex-wrap gap-3">
            {[1, 2, 3, 4, 5, 6, 7].map((day) => (
              <Toggle
                key={day}
                label={st('weekday.' + day)}
                checked={exclusions.weekdays.includes(day)}
                onChange={(checked) =>
                  setExclusions({
                    ...exclusions,
                    weekdays: checked
                      ? [...exclusions.weekdays, day]
                      : exclusions.weekdays.filter((v) => v !== day),
                  })
                }
              />
            ))}
          </div>
          <Field label={rt('excludeDate')}>
            <div className="flex gap-2">
              <Input
                type="date"
                min={startOn}
                max={endOn}
                value={excludeDate}
                onChange={(e) => setExcludeDate(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                disabled={
                  !excludeDate || excludeDate < startOn || excludeDate > endOn
                }
                onClick={() => {
                  setExclusions({
                    ...exclusions,
                    dates: [...new Set([...exclusions.dates, excludeDate])],
                  });
                  setExcludeDate('');
                }}
              >
                {rt('add')}
              </Button>
            </div>
          </Field>
          <div className="flex flex-wrap gap-2">
            {exclusions.dates.map((date) => (
              <Button
                key={date}
                type="button"
                variant="outline"
                onClick={() =>
                  setExclusions({
                    ...exclusions,
                    dates: exclusions.dates.filter((v) => v !== date),
                  })
                }
              >
                {date} · {rt('remove')}
              </Button>
            ))}
          </div>
          <Toggle
            label={rt('excludeLocked')}
            checked={exclusions.locked}
            onChange={(locked) => setExclusions({ ...exclusions, locked })}
          />
          <Notice>{rt('exclusionsHelp')}</Notice>
        </section>
        {kind === 'apply' && (
          <section className={panelClass}>
            <TargetEditor
              ctx={ctx}
              value={target}
              onChange={setTarget}
              allowUnassigned={sourceKind === 'day_override'}
            />
          </section>
        )}
        {kind === 'copy' && (
          <section className={panelClass}>
            <h3 className="font-semibold">{rt('copyMode')}</h3>
            <Field label={rt('copyMode')}>
              <select
                className={selectClass}
                value={copyMode}
                onChange={(e) => setCopyMode(e.target.value as typeof copyMode)}
              >
                <option value="weekly_rule">{rt('copy.weekly_rule')}</option>
                <option value="day_pattern">{rt('copy.day_pattern')}</option>
              </select>
            </Field>
            <Notice>{rt('copy.' + copyMode + 'Help')}</Notice>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={rt('sourceStart')}>
                <Input
                  required
                  type="date"
                  value={sourceStart}
                  onChange={(e) => setSourceStart(e.target.value)}
                />
              </Field>
              <Field label={rt('sourceEnd')}>
                <Input
                  required
                  type="date"
                  min={sourceStart}
                  value={sourceEnd}
                  onChange={(e) => setSourceEnd(e.target.value)}
                />
              </Field>
            </div>
            <Field label={rt('missingSource')}>
              <select
                className={selectClass}
                value={missing}
                onChange={(e) => setMissing(e.target.value as typeof missing)}
              >
                <option value="exclude">{rt('missing.exclude')}</option>
                <option value="explicit_unassigned">
                  {rt('missing.explicit_unassigned')}
                </option>
              </select>
            </Field>
            {missing === 'explicit_unassigned' && (
              <Notice>{rt('unassignedHelp')}</Notice>
            )}
          </section>
        )}
        <Field label={rt('reason')}>
          <Textarea
            required
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Button type="submit" disabled={!valid}>
          {rt('captureDraft')}
        </Button>
        <Notice>{rt('draftNotPublished')}</Notice>
      </fieldset>
    </form>
  );
}
