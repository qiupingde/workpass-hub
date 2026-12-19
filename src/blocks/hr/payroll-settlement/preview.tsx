import { useEffect, useRef, useState } from 'react';

import type {
  PayrollSettlementConfiguration,
  PayrollSettlementPreview,
} from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowsDetail,
  PayrollWindowsPreview,
} from '@/config/hr/payroll-windows';
import { previewPayrollSettlement } from '@/lib/hr-payroll-settlement-client';
import { previewPayrollWindows } from '@/lib/hr-payroll-windows-client';
import { Button } from '@/components/ui/button';

import { ClaimPicker } from './claim-picker';
import { claimPickerText } from './claim-picker-copy';
import { Entry, ErrorNotice, Issues, Notice, Pager, pt } from './common';
import { IntentFields } from './intent-fields';
import { PendingSourcesNotice } from './pending-sources-notice';
import { PersonPicker } from './person-picker';
import { QuantityPicker } from './quantity-picker';
import { Coverage, LineCard, SourceCard, Totals } from './results';
import {
  usePayrollReadGuard,
  usePayrollWrite,
  type PayrollContext,
} from './use-payroll';
import { validPeriod } from './validation';
import { WindowFields, WindowSummary } from './window-fields';
import { DeferredAllowance } from './window-results';
import {
  initialWindowIntent,
  isWindowIntent,
  payrollFormErrors,
  windowErrors,
  type PayrollFormIntent,
} from './window-validation';

export function PayrollPreview({
  ctx,
  config,
  existing,
  preselected,
  onClose,
}: {
  ctx: PayrollContext;
  config: PayrollSettlementConfiguration;
  existing?: PayrollWindowsDetail;
  preselected?: {
    personId: string;
    name: string;
    startOn: string;
    endOn: string;
  };
  onClose: () => void;
}) {
  const [person, setPerson] = useState<{ id: string; name: string } | null>(
      existing
        ? { id: existing.personId, name: existing.personName }
        : preselected
          ? { id: preselected.personId, name: preselected.name }
          : null
    ),
    [intent, setIntent] = useState<PayrollFormIntent>(() =>
      existing?.intent
        ? structuredClone(existing.intent)
        : initialWindowIntent(preselected)
    ),
    [result, setResult] = useState<
      PayrollSettlementPreview | PayrollWindowsPreview | null
    >(null),
    [postingConfirmed, setPostingConfirmed] = useState(!!existing),
    [datesChanged, setDatesChanged] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [errors, setErrors] = useState<string[]>([]);
  const ops = usePayrollWrite(),
    guard = usePayrollReadGuard(ctx, 'preview'),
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
  const change = (v: PayrollFormIntent) => {
    generation.current++;
    controller.current?.abort();
    setIntent(v);
    setResult(null);
    setBusy(false);
    setErrors([]);
    setError(null);
  };
  const preview = async (linePage = 1, sourcePage = 1, deferredPage = 1) => {
    const e = payrollFormErrors(intent);
    if (isWindowIntent(intent) && !postingConfirmed)
      e.push('confirmMonthEndPosting');
    if (
      existing &&
      (existing.period.kind === 'regular_window') !== isWindowIntent(intent)
    )
      e.push('invalidWindow');
    setErrors(e);
    if (e.length) return;
    const epoch = ++generation.current;
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setBusy(true);
    setError(null);
    const fingerprint = result?.sourceFingerprint;
    setResult(null);
    try {
      const shared = {
        ...(existing
          ? { payrollId: existing.id, expectedVersion: existing.version }
          : {}),
        ...(fingerprint ? { expectedSourceFingerprint: fingerprint } : {}),
        linePage,
        sourcePage,
        pageSize: 20,
      };
      const r = isWindowIntent(intent)
        ? await previewPayrollWindows(
            ctx.companyId,
            { ...shared, intent, deferredPage },
            ac.signal
          )
        : await previewPayrollSettlement(
            ctx.companyId,
            'preview',
            { ...shared, intent },
            ac.signal
          );
      if (active.current && epoch === generation.current) setResult(r);
    } catch (e) {
      if (active.current && epoch === generation.current) {
        setError(e);
        guard(e);
      }
    } finally {
      if (active.current && epoch === generation.current) setBusy(false);
    }
  };
  const save = async () => {
    if (!result || result.status !== 'ready' || !result.canCreate || busy)
      return;
    try {
      await ops.run(
        existing ? 'draft.refresh' : 'draft.create',
        {
          intent,
          expectedSourceFingerprint: result.sourceFingerprint,
          expectedIntentFingerprint: result.intentFingerprint,
          ...(existing ? { id: existing.id, version: existing.version } : {}),
        },
        undefined,
        isWindowIntent(intent) ? 'windows_v2' : 'settlement_v1'
      );
    } catch (e) {
      if (active.current) setError(e);
    }
  };
  return (
    <section className="space-y-5">
      <h2 className="text-xl font-semibold">
        {pt(existing ? 'refreshDraft' : 'newPayroll')}
      </h2>
      <Notice>{pt('previewHelp')}</Notice>
      {config.canSelectExpenseClaims && !existing && (
        <div className="space-y-3">
          <Notice>{claimPickerText('notice')}</Notice>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (isWindowIntent(intent)) {
                const { window, ...common } = intent;
                change({
                  ...common,
                  period: window.postingMonth,
                  claimRequestIds: [],
                });
              } else {
                const { period, claimRequestIds: _claims, ...common } = intent;
                change({
                  ...common,
                  window: {
                    kind: 'regular',
                    startOn: '',
                    endOn: '',
                    postingMonth: period,
                    scheduledPayOn: '',
                    fixedAllowancePosting: 'month_end',
                  },
                });
                setPostingConfirmed(false);
              }
            }}
          >
            {claimPickerText(
              isWindowIntent(intent) ? 'switchMonth' : 'switchWindow'
            )}
          </Button>
        </div>
      )}
      {!existing && (
        <PersonPicker
          ctx={ctx}
          value={person}
          onChange={(v) => {
            setPerson(v);
            change({
              ...intent,
              personId: v.id,
              quantityStatementIds: [],
              ...(!isWindowIntent(intent) ? { claimRequestIds: [] } : {}),
            });
          }}
        />
      )}
      {existing ? (
        <>
          <p>{existing.personName}</p>
          <WindowSummary value={existing.period} />
          <Notice>{pt('windowFixed')}</Notice>
        </>
      ) : isWindowIntent(intent) ? (
        <WindowFields
          value={intent.window}
          onChange={(window) => {
            if (
              window.startOn !== intent.window.startOn ||
              window.endOn !== intent.window.endOn
            )
              setDatesChanged(true);
            change({ ...intent, window });
          }}
          confirmed={postingConfirmed}
          onConfirm={(v) => {
            setPostingConfirmed(v);
            change(intent);
          }}
        />
      ) : (
        <Entry
          label="period"
          type="month"
          value={intent.period}
          onChange={(period) =>
            change({
              ...intent,
              period,
              quantityStatementIds: [],
              absenceDays: [],
            })
          }
          required
        />
      )}
      {datesChanged &&
        (intent.quantityStatementIds.length > 0 ||
          intent.absenceDays.length > 0) && (
          <Notice>{pt('windowSelectedSourcesChanged')}</Notice>
        )}
      {intent.personId &&
        (isWindowIntent(intent)
          ? windowErrors(intent.window).length === 0
          : validPeriod(intent.period)) && (
          <QuantityPicker
            key={
              intent.personId +
              (isWindowIntent(intent)
                ? intent.window.startOn + intent.window.endOn
                : intent.period)
            }
            ctx={ctx}
            personId={intent.personId}
            {...(isWindowIntent(intent)
              ? { range: intent.window }
              : { period: intent.period })}
            selected={intent.quantityStatementIds}
            onChange={(quantityStatementIds) =>
              change({ ...intent, quantityStatementIds })
            }
          />
        )}
      {config.canSelectExpenseClaims &&
        !isWindowIntent(intent) &&
        intent.personId &&
        validPeriod(intent.period) && (
          <ClaimPicker
            key={intent.personId + ':' + intent.period}
            ctx={ctx}
            personId={intent.personId}
            selected={intent.claimRequestIds ?? []}
            blocked={intent.manualLines.some(
              (line) => line.kind === 'reimbursement'
            )}
            onChange={(claimRequestIds) =>
              change({ ...intent, claimRequestIds })
            }
          />
        )}
      <IntentFields
        value={intent}
        onChange={change}
        limits={config.limits}
        canTranslateManualLabels={
          config.canTranslateManualLabels && isWindowIntent(intent)
        }
      />
      <ErrorNotice error={error} />
      <Issues codes={errors} />
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={busy || ops.busy || ops.unresolved}
          onClick={() => void preview()}
        >
          {pt(busy ? 'loading' : 'preview')}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {pt('back')}
        </Button>
      </div>
      {result && (
        <section className="space-y-5 rounded-xl border p-5">
          <h3>{pt(result.status)}</h3>
          {'representation' in result && (
            <WindowSummary value={result.period} />
          )}
          <Notice>
            {result.unapprovedTime ? (
              <div className="space-y-2">
                <p>{pt('unapprovedTimeHelp')}</p>
                <p>
                  {pt('draft')}: {result.unapprovedTime.draft} ·{' '}
                  {pt('unapprovedTimeSubmitted')}:{' '}
                  {result.unapprovedTime.submitted} ·{' '}
                  {pt('unapprovedTimeRejected')}:{' '}
                  {result.unapprovedTime.rejected} · {pt('other')}:{' '}
                  {result.unapprovedTime.other}
                </p>
              </div>
            ) : (
              pt('unapprovedTimeUnavailable')
            )}
          </Notice>
          <PendingSourcesNotice
            companyId={ctx.companyId}
            personId={result.personId}
            startOn={result.period.startOn}
            endOn={result.period.endOn}
            value={result.pendingSources}
          />
          <Issues codes={result.issues.map((x) => x.code)} />
          {result.totals ? (
            <Totals value={result.totals} />
          ) : (
            <Notice>{pt('unknownTotals')}</Notice>
          )}
          <Coverage rows={result.deductionCoverage} />
          <h3>
            {pt('lines')} · {result.lines.total}
          </h3>
          {result.lines.items.map((x) => (
            <LineCard key={x.id} value={x} />
          ))}
          <Pager
            page={result.lines.page}
            pageSize={result.lines.pageSize}
            total={result.lines.total}
            busy={busy}
            onPage={(n) =>
              void preview(
                n,
                result.sources.page,
                'deferredAllowances' in result
                  ? result.deferredAllowances.page
                  : 1
              )
            }
          />
          <h3>
            {pt('sources')} · {result.sources.total}
          </h3>
          {result.sources.items.map((x) => (
            <SourceCard key={x.reference.key} ctx={ctx} value={x} />
          ))}
          <Pager
            page={result.sources.page}
            pageSize={result.sources.pageSize}
            total={result.sources.total}
            busy={busy}
            onPage={(n) =>
              void preview(
                result.lines.page,
                n,
                'deferredAllowances' in result
                  ? result.deferredAllowances.page
                  : 1
              )
            }
          />
          {'deferredAllowances' in result && (
            <section className="space-y-3">
              <h3>
                {pt('deferredAllowances')} · {result.deferredAllowances.total}
              </h3>
              {result.deferredAllowances.items.map((x) => (
                <DeferredAllowance
                  key={x.statementId + ':' + x.code + ':' + x.occurrenceKey}
                  ctx={ctx}
                  value={x}
                />
              ))}
              <Pager
                page={result.deferredAllowances.page}
                pageSize={result.deferredAllowances.pageSize}
                total={result.deferredAllowances.total}
                busy={busy}
                onPage={(n) =>
                  void preview(result.lines.page, result.sources.page, n)
                }
              />
            </section>
          )}
          <Button
            disabled={
              !result.canCreate ||
              result.status !== 'ready' ||
              ops.busy ||
              ops.unresolved
            }
            onClick={() => void save()}
          >
            {pt('saveDraft')}
          </Button>
        </section>
      )}
    </section>
  );
}
