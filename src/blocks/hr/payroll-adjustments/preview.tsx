import { useEffect, useRef, useState } from 'react';

import type {
  PayrollAdjustmentConfiguration,
  PayrollAdjustmentDetail,
  PayrollAdjustmentIntent,
  PayrollAdjustmentOriginal,
  PayrollAdjustmentPreview,
} from '@/config/hr/payroll-adjustments';
import { previewPayrollAdjustments } from '@/lib/hr-payroll-adjustments-client';
import { Button } from '@/components/ui/button';

import { SourceCard } from '../payroll-settlement/results';
import {
  amount,
  at,
  Effect,
  Entry,
  ErrorNotice,
  Issues,
  Note,
  Notice,
  Pager,
  QueryBody,
  Summary,
  Toggle,
} from './common';
import { OriginalPicker } from './original-picker';
import { RateEditor } from './rate-editor';
import { AdjustmentLine, OriginalSummary, Settlement } from './results';
import {
  useAdjustmentQuery,
  useAdjustmentReadGuard,
  useAdjustmentWrite,
  type AdjustmentContext,
} from './use-adjustments';
import { adjustmentIntentErrors } from './validation';

export function AdjustmentPreview({
  ctx,
  config,
  originalPayrollId,
  existing,
  onClose,
}: {
  ctx: AdjustmentContext;
  config: PayrollAdjustmentConfiguration;
  originalPayrollId: string;
  existing?: PayrollAdjustmentDetail;
  onClose: () => void;
}) {
  const [originalId, setOriginalId] = useState(
    existing?.intent?.originalPayrollId || originalPayrollId
  );
  const q = useAdjustmentQuery(
    ctx,
    'original',
    { id: originalId },
    !!originalId
  );
  return (
    <section className="space-y-5">
      <h2 className="text-xl font-semibold">
        {at(existing ? 'refreshDraft' : 'newAdjustment')}
      </h2>
      <Notice>{at('previewHelp')}</Notice>
      {!originalId ? (
        <OriginalPicker
          ctx={ctx}
          select={(original) => setOriginalId(original.id)}
        />
      ) : (
        <>
          {!existing && (
            <Button variant="outline" onClick={() => setOriginalId('')}>
              {at('changeOriginal')}
            </Button>
          )}
          <QueryBody query={q}>
            {(original) => (
              <AdjustmentEditor
                key={original.id + ':' + (existing?.calculationId ?? 'new')}
                ctx={ctx}
                config={config}
                original={original}
                existing={existing}
              />
            )}
          </QueryBody>
        </>
      )}
      <Button variant="ghost" onClick={onClose}>
        {at('close')}
      </Button>
    </section>
  );
}

function AdjustmentEditor({
  ctx,
  config,
  original,
  existing,
}: {
  ctx: AdjustmentContext;
  config: PayrollAdjustmentConfiguration;
  original: PayrollAdjustmentOriginal;
  existing?: PayrollAdjustmentDetail;
}) {
  const [intent, setIntent] = useState<PayrollAdjustmentIntent>(() =>
    existing?.intent
      ? structuredClone(existing.intent)
      : {
          kind: 'revaluation',
          originalPayrollId: original.id,
          postingMonth: '',
          scheduledPayOn: '',
          rateChanges: [],
          employeeNote: '',
          managementReason: '',
        }
  );
  const [result, setResult] = useState<PayrollAdjustmentPreview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<Error | null>(null),
    [errors, setErrors] = useState<string[]>([]),
    [confirmed, setConfirmed] = useState(false);
  const ops = useAdjustmentWrite(),
    guard = useAdjustmentReadGuard(ctx, 'preview:' + original.id),
    generation = useRef(0),
    active = useRef(true),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      controller.current?.abort();
    };
  }, []);
  const change = (value: PayrollAdjustmentIntent) => {
    generation.current++;
    controller.current?.abort();
    setIntent(value);
    setResult(null);
    setBusy(false);
    setErrors([]);
    setError(null);
    setConfirmed(false);
  };
  const preview = async (linePage = 1, sourcePage = 1) => {
    const errors = adjustmentIntentErrors(intent, config.limits.maxRateChanges);
    setErrors(errors);
    if (errors.length) return;
    const epoch = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const expectedSourceFingerprint = result?.sourceFingerprint;
    setResult(null);
    setBusy(true);
    setError(null);
    setConfirmed(false);
    try {
      const response = await previewPayrollAdjustments(
        ctx.companyId,
        {
          intent,
          ...(existing
            ? { caseId: existing.id, expectedVersion: existing.version }
            : {}),
          ...(expectedSourceFingerprint ? { expectedSourceFingerprint } : {}),
          linePage,
          sourcePage,
          pageSize: 20,
        },
        abort.signal
      );
      if (active.current && epoch === generation.current) {
        setResult(response);
        guard(null);
      }
    } catch (e) {
      if (active.current && epoch === generation.current) {
        setError(e instanceof Error ? e : Error(at('requestFailed')));
        guard(e);
      }
    } finally {
      if (active.current && epoch === generation.current) setBusy(false);
    }
  };
  const save = async () => {
    if (
      !result ||
      result.status !== 'ready' ||
      !result.canCreate ||
      !confirmed ||
      busy
    )
      return;
    try {
      await ops.run(
        existing ? 'draft.refresh' : 'draft.create',
        {
          intent: result.intent,
          expectedSourceFingerprint: result.sourceFingerprint,
          expectedIntentFingerprint: result.intentFingerprint,
          ...(existing ? { id: existing.id, version: existing.version } : {}),
        },
        existing?.id
      );
    } catch (e) {
      if (active.current)
        setError(e instanceof Error ? e : Error(at('requestFailed')));
    }
  };
  return (
    <div className="space-y-5">
      <OriginalSummary value={original} />
      <Settlement value={original.currentSettlement} management />
      {original.canRevalue && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Entry
              label="postingMonth"
              type="month"
              value={intent.postingMonth}
              onChange={(postingMonth) => change({ ...intent, postingMonth })}
              required
            />
            <Entry
              label="scheduledPayOn"
              type="date"
              value={intent.scheduledPayOn}
              onChange={(scheduledPayOn) =>
                change({ ...intent, scheduledPayOn })
              }
              required
            />
          </div>
          <RateEditor
            ctx={ctx}
            originalId={original.id}
            value={intent.rateChanges}
            maximum={config.limits.maxRateChanges}
            onChange={(rateChanges) => change({ ...intent, rateChanges })}
          />
          <Note
            label="employeeNote"
            value={intent.employeeNote}
            onChange={(employeeNote) => change({ ...intent, employeeNote })}
            required={false}
          />
          <Note
            label="managementReason"
            value={intent.managementReason}
            onChange={(managementReason) =>
              change({ ...intent, managementReason })
            }
          />
          <Issues codes={errors} />
          <Button
            disabled={busy || ops.busy || ops.unresolved}
            onClick={() => void preview()}
          >
            {at('preview')}
          </Button>
        </>
      )}
      {busy && <p role="status">{at('loading')}</p>}
      <ErrorNotice error={error} />
      {result && (
        <section className="space-y-4 rounded border p-4">
          <h3 className="text-lg font-semibold">{at('previewResult')}</h3>
          <p>
            <Effect {...result.effect} />
          </p>
          <Issues codes={result.blockerCodes} />
          <Summary
            rows={[
              [at('beforeEarned'), amount(result.beforeEarnedCents)],
              [at('targetEarned'), amount(result.targetEarnedCents)],
              [at('targetNet'), amount(result.targetNetCents)],
              [at('payableCreated'), amount(result.payableCreatedCents)],
              [at('payableReleased'), amount(result.payableReleasedCents)],
              [at('recoveryCreated'), amount(result.recoveryCreatedCents)],
              [at('recoveryReleased'), amount(result.recoveryReleasedCents)],
            ]}
          />
          <Notice>{at('normalizationHelp')}</Notice>
          <h4 className="font-semibold">{at('lines')}</h4>
          {result.lines.items.map((line) => (
            <AdjustmentLine key={line.id} value={line} management />
          ))}
          <Pager
            page={result.lines.page}
            pageSize={result.lines.pageSize}
            total={result.lines.total}
            busy={busy}
            onPage={(page) => void preview(page, result.sources.page)}
          />
          <h4 className="font-semibold">{at('sources')}</h4>
          {result.sources.items.map((source) => (
            <SourceCard key={source.reference.key} ctx={ctx} value={source} />
          ))}
          <Pager
            page={result.sources.page}
            pageSize={result.sources.pageSize}
            total={result.sources.total}
            busy={busy}
            onPage={(page) => void preview(result.lines.page, page)}
          />
          {result.status === 'ready' && result.canCreate && (
            <>
              <Toggle
                checked={confirmed}
                onChange={setConfirmed}
                label={at('confirmDraft')}
              />
              <Button
                disabled={!confirmed || busy || ops.busy || ops.unresolved}
                onClick={() => void save()}
              >
                {at('saveDraft')}
              </Button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
