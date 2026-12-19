import { useState } from 'react';

import type {
  WorkQuantityAdjustmentPolicy,
  WorkQuantityAllowancePolicy,
  WorkQuantityConfiguration,
  WorkQuantityPage,
  WorkQuantityPolicyKind,
} from '@/config/hr/work-quantities';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import {
  Choice,
  Empty,
  ErrorNotice,
  Field,
  Id,
  Label,
  Notice,
  Pager,
  qt,
  QueryBody,
  Section,
  Summary,
  Toggle,
} from './common';
import { PolicyEditor } from './policy-editor';
import {
  useQuantityQuery,
  useQuantityWrite,
  type QuantityContext,
} from './use-quantities';

type Policy = WorkQuantityAdjustmentPolicy | WorkQuantityAllowancePolicy;
export function Policies({
  ctx,
  kind,
  configuration,
  selected,
  onSelect,
}: {
  ctx: QuantityContext;
  kind: WorkQuantityPolicyKind;
  configuration: WorkQuantityConfiguration;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState(''),
    [creating, setCreating] = useState(false);
  const query = useQuantityQuery<WorkQuantityPage<Policy>>(
    ctx,
    kind === 'adjustment' ? 'adjustmentPolicies' : 'allowancePolicies',
    { page: String(page), pageSize: '20', ...(status ? { status } : {}) }
  );
  return (
    <Section
      title={qt(
        kind === 'adjustment' ? 'adjustmentPolicies' : 'allowancePolicies'
      )}
    >
      <Notice>{qt('policyHelp')}</Notice>
      <div className="flex flex-wrap items-end gap-3">
        <Button
          onClick={() => {
            setCreating(true);
            onSelect('');
          }}
        >
          {qt('newPolicy')}
        </Button>
        <Choice
          label={qt('status')}
          group="status"
          value={status}
          options={['', 'draft', 'published']}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
            onSelect('');
          }}
        />
      </div>
      {creating && (
        <PolicyEditor
          ctx={ctx}
          kind={kind}
          policy={null}
          configuration={configuration}
          onSaved={(id) => {
            setCreating(false);
            onSelect(id);
          }}
          onClose={() => setCreating(false)}
        />
      )}
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length && <Empty>{qt('empty')}</Empty>}
            <div className="grid gap-3 md:grid-cols-2">
              {data.items.map((p) => (
                <article className="space-y-2 rounded-lg border p-4" key={p.id}>
                  <h3 className="font-semibold">
                    {p.definition.name} · {qt('revision')} {p.revision}
                  </h3>
                  <p>
                    <Label group="status" value={p.status} /> ·{' '}
                    {p.definition.effectiveFrom} –{' '}
                    {p.definition.effectiveUntil ?? qt('openEnded')}
                  </p>
                  {p.deactivatedFrom && (
                    <p>
                      {qt('deactivatedFrom')}: {p.deactivatedFrom}
                    </p>
                  )}
                  <Id>{p.id}</Id>
                  <div>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setCreating(false);
                        onSelect(p.id);
                      }}
                    >
                      {qt('openExact')}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
            <Pager
              page={page}
              pageSize={20}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
      {selected && !creating && (
        <PolicyDetail
          key={kind + selected}
          ctx={ctx}
          kind={kind}
          id={selected}
          configuration={configuration}
          onSelect={onSelect}
        />
      )}
    </Section>
  );
}
function PolicyDetail({
  ctx,
  kind,
  id,
  configuration,
  onSelect,
}: {
  ctx: QuantityContext;
  kind: WorkQuantityPolicyKind;
  id: string;
  configuration: WorkQuantityConfiguration;
  onSelect: (id: string) => void;
}) {
  const query = useQuantityQuery<Policy>(
    ctx,
    kind === 'adjustment' ? 'adjustmentPolicy' : 'allowancePolicy',
    { id }
  );
  const op = useQuantityWrite();
  const [editing, setEditing] = useState(false),
    [action, setAction] = useState<'publish' | 'deactivate' | null>(null),
    [ack, setAck] = useState(false),
    [reason, setReason] = useState(''),
    [date, setDate] = useState(''),
    [error, setError] = useState<Error | null>(null);
  return (
    <QueryBody query={query}>
      {(policy) => (
        <section className="space-y-4 rounded-xl border p-5">
          <h3 className="text-lg font-semibold">
            {policy.definition.name} · {qt('revision')} {policy.revision}
          </h3>
          <Id>{policy.id}</Id>
          <Summary
            rows={[
              [qt('code'), policy.definition.code],
              [qt('status'), <Label group="status" value={policy.status} />],
              [qt('effectiveFrom'), policy.definition.effectiveFrom],
              [
                qt('effectiveUntil'),
                policy.definition.effectiveUntil ?? qt('openEnded'),
              ],
              [qt('deactivatedFrom'), policy.deactivatedFrom ?? '—'],
            ]}
          />
          <p className="text-sm whitespace-pre-wrap">
            {policy.definition.applicabilityNote}
          </p>
          {editing ? (
            <PolicyEditor
              ctx={ctx}
              kind={kind}
              policy={policy}
              configuration={configuration}
              onSaved={(next) => {
                setEditing(false);
                onSelect(next);
              }}
              onClose={() => setEditing(false)}
            />
          ) : (
            <div className="flex flex-wrap gap-3">
              <Button
                disabled={op.busy || op.unresolved}
                onClick={() => setEditing(true)}
              >
                {qt(
                  policy.status === 'published' ? 'newRevision' : 'editDraft'
                )}
              </Button>
              {policy.status === 'draft' && (
                <Button
                  disabled={
                    op.busy ||
                    op.unresolved ||
                    policy.latestPublishedId === undefined
                  }
                  onClick={() => {
                    setAction('publish');
                    setAck(false);
                    setError(null);
                  }}
                >
                  {qt('publish')}
                </Button>
              )}
              {policy.status === 'published' && (
                <Button
                  variant="outline"
                  disabled={op.busy || op.unresolved}
                  onClick={() => {
                    setAction('deactivate');
                    setAck(false);
                    setError(null);
                  }}
                >
                  {qt('deactivate')}
                </Button>
              )}
            </div>
          )}
          {action && (
            <form
              className="space-y-4 rounded-lg border p-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!ack) return;
                setError(null);
                void op
                  .run(
                    (kind + 'Policy.' + action) as
                      | 'adjustmentPolicy.publish'
                      | 'allowancePolicy.publish'
                      | 'adjustmentPolicy.deactivate'
                      | 'allowancePolicy.deactivate',
                    {
                      id: policy.id,
                      version: policy.version,
                      ...(action === 'publish'
                        ? {
                            expectedLatestPublishedId: policy.latestPublishedId,
                          }
                        : { effectiveOn: date, reason }),
                    }
                  )
                  .then(() => {
                    setAction(null);
                    setAck(false);
                  })
                  .catch((e) =>
                    setError(
                      e instanceof Error ? e : Error(qt('requestFailed'))
                    )
                  );
              }}
            >
              <Notice>
                {qt(action === 'publish' ? 'publishHelp' : 'deactivateHelp')}
              </Notice>
              {action === 'deactivate' && (
                <>
                  <Field label={qt('effectiveOn')}>
                    <Input
                      type="date"
                      required
                      value={date}
                      min="2000-01-01"
                      max="2199-12-31"
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </Field>
                  <Field label={qt('reason')}>
                    <Textarea
                      required
                      maxLength={1000}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </Field>
                </>
              )}
              <Toggle
                label={qt('confirmPolicy')}
                checked={ack}
                onChange={setAck}
              />
              <ErrorNotice error={error} />
              <div className="flex flex-wrap gap-3">
                <Button
                  type="submit"
                  disabled={!ack || op.busy || op.unresolved}
                >
                  {qt('confirmAction')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={op.busy}
                  onClick={() => setAction(null)}
                >
                  {qt('close')}
                </Button>
              </div>
            </form>
          )}
        </section>
      )}
    </QueryBody>
  );
}
