import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type {
  PlanningPage,
  PlanningRun,
  PlanningRunSummary,
} from '@/config/hr/roster-planning';
import { Button, buttonVariants } from '@/components/ui/button';

import {
  ErrorNotice,
  Field,
  Label,
  Notice,
  Pager,
  pt,
  QueryBody,
  Section,
  selectClass,
  Summary,
} from './common';
import { Issues, RunForecast } from './forecast';
import { ProfileSummary } from './profiles';
import { RequestEditor } from './request-editor';
import { RunChoices } from './solution';
import {
  usePlanningQuery,
  usePlanningWrite,
  type PlanningContext,
} from './use-planning';

export function Runs({
  ctx,
  onOpen,
  onNew,
}: {
  ctx: PlanningContext;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('');
  const q = usePlanningQuery<PlanningPage<PlanningRunSummary>>(ctx, 'runs', {
    page: String(page),
    pageSize: '20',
    ...(status ? { status } : {}),
  });
  return (
    <Section title={pt('runs')}>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onNew}>{pt('newRun')}</Button>
        <Field label={pt('status')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{pt('all')}</option>
            {['draft', 'generated', 'reviewed', 'published', 'cancelled'].map(
              (s) => (
                <option key={s} value={s}>
                  {pt('status.' + s)}
                </option>
              )
            )}
          </select>
        </Field>
      </div>
      <QueryBody query={q}>
        {(d) => (
          <>
            <div className="space-y-3">
              {d.items.map((r) => (
                <article key={r.id} className="space-y-3 rounded-lg border p-4">
                  <div className="flex flex-wrap justify-between gap-3">
                    <strong>{r.name}</strong>
                    <span>
                      <Label group="status" value={r.status} /> ·{' '}
                      <Label group="outcome" value={r.outcome} />
                    </span>
                  </div>
                  <p>
                    {r.startOn} – {r.endOn}
                  </p>
                  <p className="text-sm">
                    {pt('fixedPeople')}: {r.peopleCount} · {pt('demandCount')}:{' '}
                    {r.demandCount} · {pt('slotCount')}: {r.slotCount}
                  </p>
                  <Button variant="outline" onClick={() => onOpen(r.id)}>
                    {pt('open')}
                  </Button>
                </article>
              ))}
            </div>
            {!d.items.length && <Notice>{pt('empty')}</Notice>}
            <Pager page={page} pageSize={20} total={d.total} onPage={setPage} />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
export function RunDetail({ ctx, id }: { ctx: PlanningContext; id: string }) {
  const q = usePlanningQuery<PlanningRun>(ctx, 'run', { id });
  return (
    <QueryBody query={q}>
      {(r) => <RunRecord key={r.id + ':' + r.version} ctx={ctx} row={r} />}
    </QueryBody>
  );
}
function RunRecord({
  ctx,
  row: r,
}: {
  ctx: PlanningContext;
  row: PlanningRun;
}) {
  const op = usePlanningWrite(),
    [edit, setEdit] = useState(false),
    [reason, setReason] = useState(''),
    [error, setError] = useState<Error | null>(null),
    [personId, setPerson] = useState(''),
    [ack, setAck] = useState(false);
  const action = async (
    action: 'run.generate' | 'run.review' | 'run.publish' | 'run.cancel'
  ) => {
    setError(null);
    try {
      await op.run(action, {
        id: r.id,
        version: r.version,
        ...(['run.review', 'run.publish'].includes(action)
          ? { manifestHash: r.manifestHash }
          : {}),
        ...(['run.review', 'run.cancel'].includes(action) ? { reason } : {}),
      });
    } catch (e) {
      setError(e as Error);
    }
  };
  if (edit && r.canEdit)
    return <RequestEditor ctx={ctx} row={r} onClose={() => setEdit(false)} />;
  return (
    <Section title={r.name}>
      <Summary
        rows={[
          [pt('period'), r.startOn + ' – ' + r.endOn],
          [pt('status'), <Label group="status" value={r.status} />],
          [pt('outcomeTitle'), <Label group="outcome" value={r.outcome} />],
          [pt('fixedPeople'), r.peopleCount],
          [pt('demandCount'), r.demandCount],
          [pt('slotCount'), r.slotCount],
          [pt('fixedCount'), r.counts.fixed],
          [pt('proposedCount'), r.counts.proposed],
          [pt('unfilledCount'), r.counts.unfilled],
          [pt('profileVersion'), r.profile.name + ' · v' + r.profile.revision],
        ]}
      />
      <ProfileSummary
        name={r.profile.name}
        revision={r.profile.revision}
        definition={r.profile.definition}
      />
      <Notice>
        {pt(
          r.status === 'published'
            ? 'publishedRunHelp'
            : r.status === 'cancelled'
              ? 'cancelledRunHelp'
              : 'outcomeHelp.' + r.outcome
        )}
      </Notice>
      {r.sourceCurrent !== null && (
        <Notice>
          {pt(r.sourceCurrent ? 'sourceCurrent' : 'sourceChanged')}
        </Notice>
      )}
      <p>
        {pt('reason')}: {r.reason}
      </p>
      {r.reviewReason && (
        <p>
          {pt('reviewReason')}: {r.reviewReason}
        </p>
      )}
      <Notice>{pt('preserveHelp')}</Notice>
      <Issues items={r.issues} />
      <div className="flex flex-wrap gap-2">
        {r.canEdit && (
          <Button
            variant="outline"
            disabled={op.busy || op.unresolved}
            onClick={() => setEdit(true)}
          >
            {pt('edit')}
          </Button>
        )}
        {r.canGenerate && (
          <Button
            disabled={op.busy || op.unresolved}
            onClick={() => void action('run.generate')}
          >
            {pt('generate')}
          </Button>
        )}
        {r.status === 'published' && r.planId && (
          <Link
            className={buttonVariants({ variant: 'outline' })}
            href={
              '/hr-roster?' +
              new URLSearchParams({
                companyId: ctx.companyId,
                planId: r.planId,
              })
            }
          >
            {pt('openPublishedPlan')}
          </Link>
        )}
      </div>
      {(r.canReview || r.canCancel) && (
        <Field label={pt('reviewOrCancelReason')}>
          <textarea
            className={selectClass}
            value={reason}
            maxLength={1000}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      )}
      {r.canPublish && (
        <label className="flex items-start gap-3 rounded border p-4 text-sm">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
          />
          {pt('publishAcknowledgement')}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {r.canReview && (
          <Button
            disabled={
              op.busy ||
              op.unresolved ||
              !reason.trim() ||
              r.outcome !== 'feasible' ||
              !r.sourceCurrent ||
              !r.manifestHash
            }
            onClick={() => void action('run.review')}
          >
            {pt('review')}
          </Button>
        )}
        {r.canPublish && (
          <Button
            disabled={
              op.busy ||
              op.unresolved ||
              !ack ||
              r.outcome !== 'feasible' ||
              !r.sourceCurrent ||
              !r.manifestHash
            }
            onClick={() => void action('run.publish')}
          >
            {pt('publish')}
          </Button>
        )}
        {r.canCancel && (
          <Button
            variant="destructive"
            disabled={op.busy || op.unresolved || !reason.trim()}
            onClick={() => void action('run.cancel')}
          >
            {pt('cancelRun')}
          </Button>
        )}
      </div>
      <ErrorNotice error={error} />
      <details>
        <summary className="cursor-pointer font-medium">
          {pt('fixedDemandDetails')}
        </summary>
        <div className="mt-3 space-y-3">
          {r.demands.map((d) => {
            const l = r.demandLabels?.[d.id];
            return (
              <article key={d.id} className="rounded border p-3 text-sm">
                <p>
                  {d.businessDate} · {pt('headcount')}: {d.headcount}
                </p>
                <p>
                  {pt('site')}: {l?.siteName ?? d.siteId} · {pt('shift')}:{' '}
                  {l ? l.shiftName + ' · v' + l.shiftRevision : d.shiftId}
                </p>
                <p>
                  {pt('allRequiredSkills')}:{' '}
                  {l?.skillNames.join(' / ') ||
                    (d.requiredSkillIds.length
                      ? d.requiredSkillIds.join(' / ')
                      : pt('noneRequired'))}
                </p>
              </article>
            );
          })}
        </div>
      </details>
      {r.generatedAt !== null && (
        <>
          <section className="space-y-3">
            <h3 className="text-lg font-semibold">{pt('choices')}</h3>
            <RunChoices
              ctx={ctx}
              id={r.id}
              published={r.status === 'published'}
            />
          </section>
          <section className="space-y-3">
            <Field label={pt('forecastPerson')}>
              <select
                className={selectClass}
                value={personId}
                onChange={(e) => setPerson(e.target.value)}
              >
                <option value="">{pt('choose')}</option>
                {r.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.personName} · {p.personCode}
                  </option>
                ))}
              </select>
            </Field>
            <RunForecast ctx={ctx} id={r.id} personId={personId} />
          </section>
        </>
      )}
    </Section>
  );
}
