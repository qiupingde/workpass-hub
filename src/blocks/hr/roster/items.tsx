import { useState } from 'react';

import type {
  RosterDay,
  RosterPage,
  RosterPlan,
  RosterPlanItem,
  RosterSourceRef,
  RosterTarget,
} from '@/config/hr/roster';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { AttendanceTimeDetail } from '../attendance-workspace/time-detail';
import {
  Field,
  Label,
  Notice,
  Pager,
  panelClass,
  QueryBody,
  rt,
  selectClass,
  Toggle,
} from './common';
import { SourceSummary, TargetSummary } from './source-summary';
import { TargetEditor, targetValid } from './target-editor';
import {
  useRosterOperations,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

function ItemEditor({
  ctx,
  plan,
  item,
  onClose,
}: {
  ctx: RosterContext;
  plan: RosterPlan;
  item: RosterPlanItem;
  onClose: () => void;
}) {
  const ops = useRosterOperations();
  const withdrawal = plan.kind === 'withdraw';
  const [custom, setCustom] = useState(!!item.override),
    [target, setTarget] = useState<RosterTarget>(
      item.override ||
        item.target ||
        plan.template || { kind: 'shift', shiftId: '' }
    ),
    [excluded, setExcluded] = useState(item.excluded),
    [dayOverride, setDayOverride] = useState(item.isDayOverride),
    [reason, setReason] = useState(item.reason || ''),
    [replacement, setReplacement] = useState<RosterSourceRef[]>(
      item.replacementSources
    );
  const day = useRosterQuery<RosterDay>(
    ctx,
    'day',
    { personId: item.personId || '', businessDate: item.businessDate || '' },
    !withdrawal && !!item.personId && !!item.businessDate
  );
  const layer = dayOverride ? 'day_override' : plan.sourceKind;
  return (
    <form
      className="space-y-4 rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!withdrawal && custom && !targetValid(target)) return;
        void ops
          .run({
            action: 'plan.update',
            data: {
              id: plan.id,
              version: plan.version,
              items: [
                {
                  id: item.id,
                  version: item.version,
                  excluded,
                  reason: reason.trim(),
                  ...(!withdrawal
                    ? {
                        override: custom ? target : null,
                        isDayOverride: dayOverride,
                        replacementSources: replacement,
                      }
                    : {}),
                },
              ],
            },
          })
          .then(onClose)
          .catch(() => {});
      }}
    >
      <fieldset disabled={ops.busy || ops.unresolved} className="space-y-4">
        <Toggle
          label={rt('excludeItem')}
          checked={excluded}
          onChange={setExcluded}
        />
        {!withdrawal && (
          <>
            <Toggle
              label={rt('individualTarget')}
              checked={custom}
              onChange={setCustom}
            />
            <Toggle
              label={rt('promoteDayOverride')}
              checked={dayOverride}
              onChange={(value) => {
                setDayOverride(value);
                setReplacement([]);
                if (!value && target.kind === 'unassigned')
                  setTarget({ kind: 'shift', shiftId: '' });
              }}
            />
            <Notice>{rt('promoteHelp')}</Notice>
            {custom && (
              <TargetEditor
                ctx={ctx}
                value={target}
                onChange={setTarget}
                allowUnassigned={
                  dayOverride || plan.sourceKind === 'day_override'
                }
                allowPattern
              />
            )}
          </>
        )}
        <Field label={rt('reason')}>
          <Textarea
            required={dayOverride || excluded || replacement.length > 0}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {!withdrawal && (
          <>
            <h4 className="font-medium">{rt('replacementSources')}</h4>
            <Notice>{rt('replacementHelp')}</Notice>
            <QueryBody query={day}>
              {(current) => (
                <>
                  {current.candidates
                    .filter((row) => row.kind === layer)
                    .map((row) => {
                      const checked = replacement.some(
                        (v) =>
                          v.recordType === row.recordType && v.id === row.id
                      );
                      return (
                        <Toggle
                          key={row.recordType + row.id}
                          label={
                            configuredText(
                              row.label,
                              row.labelTranslations,
                              getLocale()
                            ) +
                            ' · ' +
                            rt('source.' + row.kind) +
                            ' · ' +
                            row.id
                          }
                          checked={checked}
                          onChange={(checked) =>
                            setReplacement(
                              checked
                                ? [
                                    ...replacement,
                                    {
                                      recordType: row.recordType,
                                      id: row.id,
                                      version: row.version,
                                    },
                                  ]
                                : replacement.filter(
                                    (v) =>
                                      v.id !== row.id ||
                                      v.recordType !== row.recordType
                                  )
                            )
                          }
                        />
                      );
                    })}
                  {!current.candidates.some((row) => row.kind === layer) && (
                    <p>{rt('noReplacement')}</p>
                  )}
                </>
              )}
            </QueryBody>
          </>
        )}
        <div className="flex gap-2">
          <Button
            type="submit"
            disabled={
              !withdrawal &&
              (day.isFetching ||
                !!day.error ||
                (custom && !targetValid(target)))
            }
          >
            {rt('save')}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {rt('close')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
export function PlanItems({
  ctx,
  plan,
  onDay,
}: {
  ctx: RosterContext;
  plan: RosterPlan;
  onDay: (personId: string, date: string) => void;
}) {
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState('all'),
    [date, setDate] = useState(''),
    [edit, setEdit] = useState(''),
    [timeId, setTime] = useState('');
  const query = useRosterQuery<RosterPage<RosterPlanItem>>(ctx, 'items', {
    planId: plan.id,
    page: String(page),
    pageSize: '20',
    filter,
    ...(date ? { date } : {}),
  });
  return (
    <section className="space-y-4">
      <h3 className="text-xl font-semibold">{rt('planItems')}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={rt('filter')}>
          <select
            className={selectClass}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
              setEdit('');
              setTime('');
            }}
          >
            {['all', 'included', 'excluded', 'errors', 'changed'].map((v) => (
              <option key={v} value={v}>
                {rt('filter.' + v)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={rt('dateFilter')}>
          <Input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setPage(1);
              setEdit('');
              setTime('');
            }}
          />
        </Field>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length && <Notice>{rt('empty')}</Notice>}
            {data.items.map((item) => (
              <article className={panelClass} key={item.id}>
                {!item.available ? (
                  <Notice>{rt('unavailable')}</Notice>
                ) : (
                  <>
                    <div className="flex flex-wrap justify-between gap-3">
                      <div>
                        <h4 className="font-semibold">
                          {item.personName} · {item.businessDate}
                        </h4>
                        <p className="text-xs">
                          #{item.ordinal} ·{' '}
                          <Label group="lifecycle" value={item.lifecycle} />{' '}
                          {item.excluded && ' · ' + rt('excluded')}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {item.canEdit && (
                          <Button
                            variant="outline"
                            onClick={() =>
                              setEdit(edit === item.id ? '' : item.id)
                            }
                          >
                            {rt('editItem')}
                          </Button>
                        )}
                        {item.personId && item.businessDate && (
                          <Button
                            variant="outline"
                            onClick={() =>
                              onDay(item.personId!, item.businessDate!)
                            }
                          >
                            {rt('dayDetails')}
                          </Button>
                        )}
                      </div>
                    </div>
                    {item.exclusionReason && (
                      <p>
                        <Label
                          group="excludedReason"
                          value={item.exclusionReason}
                        />
                      </p>
                    )}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <p className="font-medium">
                          {rt(
                            plan.status === 'published'
                              ? 'beforePublished'
                              : plan.status === 'cancelled'
                                ? 'beforeCancelled'
                                : 'before'
                          )}
                        </p>
                        <SourceSummary source={item.before} />
                      </div>
                      <div>
                        <p className="font-medium">
                          {rt(
                            plan.status === 'published'
                              ? 'afterPublished'
                              : plan.status === 'cancelled'
                                ? 'afterCancelled'
                                : 'after'
                          )}
                        </p>
                        <SourceSummary source={item.after} />
                      </div>
                    </div>
                    <details>
                      <summary className="cursor-pointer text-sm">
                        {rt('target')}
                      </summary>
                      <TargetSummary
                        target={item.override || item.target || plan.template}
                      />
                    </details>
                    {item.dayControl?.locked && <Notice>{rt('locked')}</Notice>}
                    {item.issues.map((issue, index) => (
                      <div
                        key={issue.code + index}
                        className={
                          issue.severity === 'error'
                            ? 'border-destructive rounded border p-3 text-sm'
                            : 'rounded border p-3 text-sm'
                        }
                      >
                        <p>{issue.message}</p>
                        {issue.relatedRecord && (
                          <>
                            <p className="mt-1 text-xs break-all">
                              {rt('related.' + issue.relatedRecord.type)} ·{' '}
                              {issue.relatedRecord.id}
                            </p>
                            {issue.relatedRecord.canOpenRecord &&
                            issue.relatedRecord.type === 'timesheet' ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setTime(issue.relatedRecord!.id)}
                              >
                                {rt('openExactRecord')}
                              </Button>
                            ) : (
                              <p className="text-xs">{rt('contactHR')}</p>
                            )}
                          </>
                        )}
                      </div>
                    ))}
                    {edit === item.id && item.canEdit && (
                      <ItemEditor
                        key={item.id + ':' + item.version + ':' + plan.version}
                        ctx={ctx}
                        plan={plan}
                        item={item}
                        onClose={() => setEdit('')}
                      />
                    )}
                  </>
                )}
              </article>
            ))}
            <Pager
              page={page}
              pageSize={20}
              total={data.total}
              onPage={(p) => {
                setPage(p);
                setEdit('');
                setTime('');
              }}
            />
            {timeId && (
              <AttendanceTimeDetail
                key={timeId}
                ctx={ctx}
                id={timeId}
                onClose={() => setTime('')}
              />
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
