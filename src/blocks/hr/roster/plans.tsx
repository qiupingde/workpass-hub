import { useEffect, useRef, useState } from 'react';

import type {
  RosterPage,
  RosterPlan,
  RosterPlanSummary,
  RosterTarget,
} from '@/config/hr/roster';
import { apiGet } from '@/lib/api-client';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import {
  ErrorNotice,
  Field,
  Label,
  Notice,
  Pager,
  panelClass,
  QueryBody,
  rt,
  selectClass,
  Summary,
  Toggle,
} from './common';
import { PlanItems } from './items';
import { advanceRosterPreview } from './preview-runner';
import { TargetEditor, targetValid } from './target-editor';
import {
  rosterUrl,
  useRosterOperations,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

export function Plans({
  ctx,
  onPlan,
}: {
  ctx: RosterContext;
  onPlan: (id: string) => void;
}) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState(''),
    [search, setSearch] = useState(''),
    [applied, setApplied] = useState('');
  const query = useRosterQuery<RosterPage<RosterPlanSummary>>(ctx, 'plans', {
    page: String(page),
    pageSize: '20',
    ...(status ? { status } : {}),
    search: applied,
  });
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <Input
          className="max-w-xs"
          aria-label={rt('search')}
          placeholder={rt('searchPlans')}
          maxLength={100}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Button
          variant="outline"
          onClick={() => {
            setApplied(search.trim());
            setPage(1);
          }}
        >
          {rt('search')}
        </Button>
        <select
          aria-label={rt('status')}
          className={selectClass}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{rt('all')}</option>
          {['draft', 'published', 'cancelled'].map((v) => (
            <option key={v} value={v}>
              {rt('status.' + v)}
            </option>
          ))}
        </select>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {rt('refresh')}
        </Button>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length && <Notice>{rt('noPlans')}</Notice>}
            {data.items.map((row) => (
              <article className={panelClass} key={row.id}>
                <div className="flex flex-wrap justify-between gap-3">
                  <h3 className="font-semibold">
                    {row.name} · v{row.revision}
                  </h3>
                  <Label group="status" value={row.status} />
                </div>
                <p>
                  {row.startOn}–{row.endOn} · {rt('source.' + row.sourceKind)} ·{' '}
                  {configuredText(
                    row.sourceLabel,
                    row.sourceLabelTranslations,
                    getLocale()
                  )}
                </p>
                <Summary
                  rows={[
                    [rt('people'), row.counts.people],
                    [rt('personDays'), row.counts.personDays],
                    [rt('changed'), row.counts.changed],
                    [rt('errors'), row.counts.errors],
                  ]}
                />
                <Button variant="outline" onClick={() => onPlan(row.id)}>
                  {rt('openPlan')}
                </Button>
              </article>
            ))}
            <Pager
              page={page}
              pageSize={20}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
function PlanEdit({
  ctx,
  plan,
  onClose,
}: {
  ctx: RosterContext;
  plan: RosterPlan;
  onClose: () => void;
}) {
  const ops = useRosterOperations(),
    [name, setName] = useState(plan.name),
    [reason, setReason] = useState(plan.reason),
    [target, setTarget] = useState<RosterTarget>(
      plan.template || { kind: 'shift', shiftId: '' }
    ),
    [changeTemplate, setChange] = useState(false);
  return (
    <form
      className={panelClass}
      onSubmit={(e) => {
        e.preventDefault();
        void ops
          .run({
            action: 'plan.update',
            data: {
              id: plan.id,
              version: plan.version,
              name: name.trim(),
              reason: reason.trim(),
              ...(changeTemplate ? { template: target } : {}),
            },
          })
          .then(onClose)
          .catch(() => {});
      }}
    >
      <fieldset disabled={ops.busy || ops.unresolved} className="space-y-4">
        <Field label={rt('name')}>
          <Input
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={rt('reason')}>
          <Textarea
            required
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        {plan.kind !== 'withdraw' && (
          <>
            <Toggle
              checked={changeTemplate}
              onChange={setChange}
              label={rt('changeTemplate')}
            />
            {changeTemplate && (
              <TargetEditor
                ctx={ctx}
                value={target}
                onChange={setTarget}
                allowUnassigned={plan.sourceKind === 'day_override'}
              />
            )}
          </>
        )}
        <Notice>{rt('editResetsPreview')}</Notice>
        <div className="flex gap-2">
          <Button
            type="submit"
            disabled={changeTemplate && !targetValid(target)}
          >
            {rt('save')}
          </Button>
          <Button variant="outline" type="button" onClick={onClose}>
            {rt('close')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
export function PlanDetail({
  ctx,
  id,
  onWithdraw,
  onDay,
}: {
  ctx: RosterContext;
  id: string;
  onWithdraw: (plan: RosterPlan) => void;
  onDay: (personId: string, date: string) => void;
}) {
  const query = useRosterQuery<RosterPlan>(ctx, 'plan', { id });
  const ops = useRosterOperations();
  const [edit, setEdit] = useState(false),
    [confirmed, setConfirmed] = useState(''),
    [cancelReason, setCancelReason] = useState('');
  const [previewRunning, setPreviewRunning] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [previewError, setPreviewError] = useState<Error | null>(null);
  const stopped = useRef(false),
    mounted = useRef(true),
    previewInFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopped.current = true;
    };
  }, []);
  const previewAll = async (plan: RosterPlan, restart: boolean) => {
    if (previewInFlight.current || ops.busy || ops.unresolved) return;
    previewInFlight.current = true;
    stopped.current = false;
    setPreviewRunning(true);
    setPreviewError(null);
    setConfirmed('');
    setPreviewProgress(restart ? 0 : plan.previewProcessed);
    try {
      await advanceRosterPreview({
        initial: plan,
        restart,
        stopped: () => stopped.current || !mounted.current,
        post: (current, reset) =>
          ops.run({
            action: 'plan.preview',
            data: {
              id: current.id,
              version: current.version,
              ...(reset ? { restart: true } : {}),
            },
          }),
        read: () =>
          apiGet<RosterPlan>(rosterUrl(ctx.companyId, 'plan', { id: plan.id })),
        onProgress: (current) => {
          if (mounted.current) setPreviewProgress(current.previewProcessed);
        },
      });
    } catch (cause) {
      if (mounted.current) {
        const message = cause instanceof Error ? cause.message : '';
        setPreviewError(
          new Error(
            ['preview_changed', 'preview_not_available'].includes(message)
              ? rt(message)
              : message || rt('requestFailed')
          )
        );
        await query.refetch();
      }
    } finally {
      previewInFlight.current = false;
      if (mounted.current) setPreviewRunning(false);
    }
  };
  return (
    <div className="space-y-4">
      <ErrorNotice error={previewError} />
      {previewRunning && (
        <div className="space-y-3 rounded-lg border p-4">
          <p role="status">
            {rt('previewProgress')}: {previewProgress} · {rt('autoPreviewHelp')}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              stopped.current = true;
            }}
          >
            {rt('stopAfterPortion')}
          </Button>
        </div>
      )}
      <QueryBody query={query}>
        {(plan) => (
          <fieldset disabled={previewRunning}>
            <section className="space-y-5">
              <article className={panelClass}>
                <div className="flex flex-wrap justify-between gap-3">
                  <h2 className="text-xl font-semibold">
                    {plan.name} · v{plan.revision}
                  </h2>
                  <Label group="status" value={plan.status} />
                </div>
                <p>
                  {plan.startOn}–{plan.endOn} ·{' '}
                  {rt('source.' + plan.sourceKind)} ·{' '}
                  {configuredText(
                    plan.sourceLabel,
                    plan.sourceLabelTranslations,
                    getLocale()
                  )}
                </p>
                <p className="text-xs break-all">
                  {rt('reference')}: {plan.id}
                </p>
                <Summary
                  rows={(
                    Object.entries(plan.counts) as [
                      keyof typeof plan.counts,
                      number,
                    ][]
                  ).map(([key, value]) => [rt('count.' + key), value])}
                />
                <Notice>{rt('atomicHelp')}</Notice>
                <p>
                  {rt('previewProgress')}: {plan.previewProcessed}/
                  {plan.counts.personDays} ·{' '}
                  {rt(
                    plan.status !== 'draft'
                      ? 'status.' + plan.status
                      : plan.ready
                        ? 'ready'
                        : plan.previewComplete
                          ? 'previewComplete'
                          : 'previewIncomplete'
                  )}
                </p>
                <div className="flex flex-wrap gap-3">
                  <Button
                    variant="outline"
                    disabled={ops.busy}
                    onClick={() => void query.refetch()}
                  >
                    {rt('refresh')}
                  </Button>
                  {plan.canEdit && (
                    <Button
                      variant="outline"
                      disabled={ops.busy || ops.unresolved}
                      onClick={() => setEdit(!edit)}
                    >
                      {rt('editPlan')}
                    </Button>
                  )}
                  {plan.canPreview && (
                    <>
                      <Button
                        disabled={
                          ops.busy || ops.unresolved || plan.previewComplete
                        }
                        onClick={() => void previewAll(plan, false)}
                      >
                        {rt(
                          plan.previewProcessed
                            ? 'continuePreview'
                            : 'startPreview'
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={
                          ops.busy || ops.unresolved || plan.previewComplete
                        }
                        onClick={() =>
                          void ops
                            .run({
                              action: 'plan.preview',
                              data: { id: plan.id, version: plan.version },
                            })
                            .catch(() => {})
                        }
                      >
                        {rt('previewOnePortion')}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={ops.busy || ops.unresolved}
                        onClick={() => void previewAll(plan, true)}
                      >
                        {rt('restartPreview')}
                      </Button>
                    </>
                  )}
                  {plan.canWithdraw && (
                    <Button
                      variant="outline"
                      disabled={ops.busy || ops.unresolved}
                      onClick={() => onWithdraw(plan)}
                    >
                      {rt('withdrawPlan')}
                    </Button>
                  )}
                </div>
                {plan.canPublish && plan.manifestHash && (
                  <div key={plan.version} className="space-y-3 border-t pt-4">
                    <Toggle
                      label={rt('confirmPublish')}
                      checked={
                        confirmed === `${plan.version}:${plan.manifestHash}`
                      }
                      onChange={(checked) =>
                        setConfirmed(
                          checked ? `${plan.version}:${plan.manifestHash}` : ''
                        )
                      }
                    />
                    <Button
                      disabled={
                        confirmed !== `${plan.version}:${plan.manifestHash}` ||
                        ops.busy ||
                        ops.unresolved
                      }
                      onClick={() =>
                        void ops
                          .run({
                            action: 'plan.publish',
                            data: {
                              id: plan.id,
                              version: plan.version,
                              manifestHash: plan.manifestHash!,
                            },
                          })
                          .then(() => setConfirmed(''))
                          .catch(() => setConfirmed(''))
                      }
                    >
                      {rt('publish')}
                    </Button>
                  </div>
                )}
              </article>
              {edit && plan.canEdit && (
                <PlanEdit
                  key={plan.version}
                  ctx={ctx}
                  plan={plan}
                  onClose={() => setEdit(false)}
                />
              )}
              <PlanItems ctx={ctx} plan={plan} onDay={onDay} />
              {plan.canCancel && (
                <form
                  className={panelClass}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void ops
                      .run({
                        action: 'plan.cancel',
                        data: {
                          id: plan.id,
                          version: plan.version,
                          reason: cancelReason.trim(),
                        },
                      })
                      .then(() => setCancelReason(''))
                      .catch(() => {});
                  }}
                >
                  <h3 className="font-medium">{rt('cancelDraft')}</h3>
                  <Notice>{rt('cancelDraftHelp')}</Notice>
                  <Field label={rt('reason')}>
                    <Textarea
                      required
                      maxLength={1000}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                    />
                  </Field>
                  <Button
                    type="submit"
                    variant="outline"
                    disabled={
                      ops.busy || ops.unresolved || !cancelReason.trim()
                    }
                  >
                    {rt('cancelDraft')}
                  </Button>
                </form>
              )}
            </section>
          </fieldset>
        )}
      </QueryBody>
    </div>
  );
}
