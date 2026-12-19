import { useState } from 'react';

import type {
  WorkLimitConfiguration,
  WorkLimitPage,
  WorkLimitPolicy,
  WorkLimitPolicySpec,
  WorkLimitRule,
  WorkLimitStage,
} from '@/config/hr/work-limits';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import {
  ErrorNotice,
  Field,
  Label,
  Minutes,
  Notice,
  Pager,
  QueryBody,
  Section,
  selectClass,
  Status,
  wt,
} from './common';
import {
  useWorkLimitsQuery,
  useWorkLimitsWrite,
  type WorkLimitsContext,
} from './use-work-limits';

export function PolicySummary({
  policy,
  saved = false,
}: {
  policy: WorkLimitPolicy;
  saved?: boolean;
}) {
  return (
    <div className="space-y-3">
      <p className="font-medium">
        {policy.name} · {wt('revision')} {policy.revision}{' '}
        <Status
          value={!saved && policy.isCurrent ? 'current' : policy.status}
        />
      </p>
      <p>
        {wt('enforcementStage')}:{' '}
        <Label group="stage" value={policy.definition.enforcementStage} /> ·{' '}
        {wt('weekStartsOn')}: {wt('weekday.' + policy.definition.weekStartsOn)}
      </p>
      <Notice>{wt('stageHelp.' + policy.definition.enforcementStage)}</Notice>
      <ul className="space-y-2">
        {policy.definition.rules.map((r) => (
          <li
            key={r.window + r.metric}
            className="bg-muted/50 flex flex-wrap gap-x-3 rounded-md p-3"
          >
            <Label group="window" value={r.window} />
            <Label group="metric" value={r.metric} />
            <Minutes value={r.maxMinutes} />
            <Label group="mode" value={r.mode} />
          </li>
        ))}
      </ul>
    </div>
  );
}
export function Policies({
  ctx,
  configuration,
}: {
  ctx: WorkLimitsContext;
  configuration: WorkLimitConfiguration;
}) {
  const [page, setPage] = useState(1),
    [editing, setEditing] = useState<WorkLimitPolicy | 'new' | null>(null),
    [confirm, setConfirm] = useState<{
      policy: WorkLimitPolicy;
      action: 'publish' | 'deactivate';
    } | null>(null);
  const [reason, setReason] = useState(''),
    [ack, setAck] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState<Error | null>(null);
  const query = useWorkLimitsQuery<WorkLimitPage<WorkLimitPolicy>>(
    ctx,
    'policies',
    { page: String(page), pageSize: '20' }
  );
  const op = useWorkLimitsWrite();
  const apply = async () => {
    if (!confirm || !ack) return;
    setError(null);
    try {
      await op.run('policy.' + confirm.action, {
        id: confirm.policy.id,
        version: confirm.policy.version,
        ...(confirm.action === 'publish'
          ? { expectedCurrentId: configuration.policy?.id ?? null }
          : { reason }),
      });
      setConfirm(null);
      setMessage(
        wt(confirm.action === 'publish' ? 'published' : 'deactivated')
      );
    } catch (e) {
      setError(e instanceof Error ? e : new Error(wt('requestFailed')));
    }
  };
  return (
    <Section title={wt('policies')}>
      <Notice>{wt('policyHelp')}</Notice>
      {message && <p role="status">{message}</p>}
      {configuration.canManage && (
        <Button
          onClick={() => {
            setEditing('new');
            setConfirm(null);
          }}
        >
          {wt('newPolicy')}
        </Button>
      )}
      {editing && (
        <PolicyEditor
          key={editing === 'new' ? 'new' : editing.id}
          policy={editing === 'new' ? null : editing}
          onDone={() => {
            setEditing(null);
            setPage(1);
            setMessage(wt('draftSaved'));
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {confirm && (
        <div className="space-y-4 rounded-xl border p-4">
          <h3 className="font-semibold">
            {wt(confirm.action === 'publish' ? 'publish' : 'deactivate')}
          </h3>
          <PolicySummary policy={confirm.policy} />
          <Notice>
            {wt(
              confirm.action === 'publish' ? 'publishHelp' : 'deactivateHelp'
            )}
          </Notice>
          {confirm.action === 'deactivate' && (
            <Field label={wt('reason')}>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
              />
            </Field>
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
            />
            {wt('confirmPolicy')}
          </label>
          <ErrorNotice error={error} />
          <div className="flex gap-2">
            <Button
              disabled={
                op.busy ||
                op.unresolved ||
                !ack ||
                (confirm.action === 'deactivate' && !reason.trim())
              }
              onClick={() => void apply()}
            >
              {wt('confirm')}
            </Button>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              {wt('cancel')}
            </Button>
          </div>
        </div>
      )}
      <QueryBody query={query}>
        {(data) => (
          <>
            <div className="space-y-4">
              {data.items.map((p) => (
                <article key={p.id} className="space-y-3 rounded-xl border p-4">
                  <PolicySummary policy={p} />
                  {configuration.canManage && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        disabled={op.busy || op.unresolved}
                        onClick={() => {
                          setEditing(p);
                          setConfirm(null);
                        }}
                      >
                        {wt(
                          p.status === 'published' ? 'copyPolicy' : 'editDraft'
                        )}
                      </Button>
                      {(p.status === 'draft' || p.isCurrent) && (
                        <Button
                          variant="outline"
                          disabled={op.busy || op.unresolved}
                          onClick={() => {
                            setConfirm({
                              policy: p,
                              action:
                                p.status === 'draft' ? 'publish' : 'deactivate',
                            });
                            setAck(false);
                            setReason('');
                            setError(null);
                            setEditing(null);
                          }}
                        >
                          {wt(p.status === 'draft' ? 'publish' : 'deactivate')}
                        </Button>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
            {!data.items.length && <Notice>{wt('noPolicies')}</Notice>}
            <Pager
              page={data.page}
              total={data.total}
              pageSize={data.pageSize}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
function PolicyEditor({
  policy,
  onDone,
  onClose,
}: {
  policy: WorkLimitPolicy | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(policy?.name ?? ''),
    [stage, setStage] = useState<WorkLimitStage | ''>(
      policy?.definition.enforcementStage ?? ''
    ),
    [week, setWeek] = useState(
      policy ? String(policy.definition.weekStartsOn) : ''
    );
  const [rules, setRules] = useState<
    Array<Omit<WorkLimitRule, 'maxMinutes'> & { minutes: string }>
  >(
    () =>
      policy?.definition.rules.map((r) => ({
        ...r,
        minutes: String(r.maxMinutes),
      })) ?? []
  );
  const [error, setError] = useState<Error | null>(null);
  const op = useWorkLimitsWrite();
  const save = async () => {
    setError(null);
    try {
      if (
        !name.trim() ||
        !stage ||
        week === '' ||
        !rules.length ||
        rules.length > 6 ||
        new Set(rules.map((r) => r.window + r.metric)).size !== rules.length ||
        rules.some(
          (r) =>
            !/^\d+$/.test(r.minutes) ||
            Number(r.minutes) < 0 ||
            Number(r.minutes) >
              { day: 1440, week: 10080, month: 44640 }[r.window] ||
            !Number.isSafeInteger(Number(r.minutes))
        )
      )
        throw new Error(wt('invalidPolicy'));
      const definition: WorkLimitPolicySpec = {
        enforcementStage: stage,
        weekStartsOn: Number(week),
        rules: rules.map(({ minutes, ...r }) => ({
          ...r,
          maxMinutes: Number(minutes),
        })),
      };
      await op.run('policy.save', {
        ...(policy ? { id: policy.id, version: policy.version } : {}),
        name: name.trim(),
        definition,
      });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e : new Error(wt('requestFailed')));
    }
  };
  const update = (index: number, changes: Partial<(typeof rules)[number]>) =>
    setRules((old) =>
      old.map((r, i) => (i === index ? { ...r, ...changes } : r))
    );
  return (
    <form
      className="space-y-4 rounded-xl border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 className="font-semibold">
        {wt(policy?.status === 'published' ? 'copyPolicy' : 'editDraft')}
      </h3>
      {policy?.status === 'published' && (
        <Notice>{wt('copyPolicyHelp')}</Notice>
      )}
      <Field label={wt('name')}>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={100}
        />
      </Field>
      <Field label={wt('enforcementStage')}>
        <select
          className={selectClass}
          value={stage}
          onChange={(e) => setStage(e.target.value as WorkLimitStage)}
          required
        >
          <option value="">{wt('choose')}</option>
          {(['save', 'submit', 'approve'] as const).map((s) => (
            <option key={s} value={s}>
              {wt('stage.' + s)}
            </option>
          ))}
        </select>
      </Field>
      {stage && <Notice>{wt('stageHelp.' + stage)}</Notice>}
      <Field label={wt('weekStartsOn')}>
        <select
          className={selectClass}
          value={week}
          onChange={(e) => setWeek(e.target.value)}
          required
        >
          <option value="">{wt('choose')}</option>
          {Array.from({ length: 7 }, (_, i) => (
            <option value={i} key={i}>
              {wt('weekday.' + i)}
            </option>
          ))}
        </select>
      </Field>
      {rules.map((r, i) => (
        <div
          className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-5"
          key={i}
        >
          <Field label={wt('window')}>
            <select
              className={selectClass}
              value={r.window}
              onChange={(e) =>
                update(i, { window: e.target.value as WorkLimitRule['window'] })
              }
            >
              {['day', 'week', 'month'].map((v) => (
                <option key={v} value={v}>
                  {wt('window.' + v)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={wt('metric')}>
            <select
              className={selectClass}
              value={r.metric}
              onChange={(e) =>
                update(i, { metric: e.target.value as WorkLimitRule['metric'] })
              }
            >
              {['work_minutes', 'overtime_minutes'].map((v) => (
                <option key={v} value={v}>
                  {wt('metric.' + v)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={wt('maxMinutes')}>
            <Input
              type="number"
              value={r.minutes}
              min="0"
              max={{ day: 1440, week: 10080, month: 44640 }[r.window]}
              step="1"
              required
              onChange={(e) => update(i, { minutes: e.target.value })}
            />
          </Field>
          <Field label={wt('mode')}>
            <select
              className={selectClass}
              value={r.mode}
              onChange={(e) =>
                update(i, { mode: e.target.value as WorkLimitRule['mode'] })
              }
            >
              {['warn', 'block'].map((v) => (
                <option key={v} value={v}>
                  {wt('mode.' + v)}
                </option>
              ))}
            </select>
          </Field>
          <Button
            type="button"
            variant="outline"
            onClick={() => setRules((old) => old.filter((_, n) => n !== i))}
          >
            {wt('removeRule')}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={rules.length >= 6}
        onClick={() =>
          setRules((old) => [
            ...old,
            {
              window: 'day',
              metric: 'work_minutes',
              mode: 'warn',
              minutes: '',
            },
          ])
        }
      >
        {wt('addRule')}
      </Button>
      <ErrorNotice error={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={op.busy || op.unresolved}>
          {wt('saveDraft')}
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          {wt('cancel')}
        </Button>
      </div>
    </form>
  );
}
