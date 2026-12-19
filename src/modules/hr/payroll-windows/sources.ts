import type {
  PayrollWindowPeriod,
  PayrollWindowsIntent,
  PayrollWindowsLine,
  PayrollWindowsPreview,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { PayrollCalculationError } from '../payroll-settlement/math';
import {
  boundedJson,
  hash,
  type PayrollRow,
} from '../payroll-settlement/shared';
import { pageOf, preparePayrollSources } from '../payroll-settlement/sources';
import { prepareWindowRounding, windowTotals, type Head } from './ledger';
import { naturalMonths, sourceIntent } from './validation';

export function windowPeriod(
  intent: PayrollWindowsIntent,
  timezone: string,
  windowId: string | null = null
): PayrollWindowPeriod {
  return {
    kind: 'regular_window',
    windowId,
    startOn: intent.window.startOn,
    endOn: intent.window.endOn,
    postingMonth: intent.window.postingMonth,
    scheduledPayOn: intent.window.scheduledPayOn,
    fixedAllowancePosting: 'month_end',
    naturalMonths: naturalMonths(intent.window),
    timezone,
  };
}

export async function preparePayrollWindowSources(
  ctx: HrContext,
  intent: PayrollWindowsIntent,
  payroll?: PayrollRow,
  options: { excludeAllocations?: boolean; headOverrides?: Head[] } = {}
) {
  const p = await preparePayrollSources(ctx, sourceIntent(intent), payroll, {
    window: intent.window,
    excludeAllocations: options.excludeAllocations,
  });
  let ledger: Awaited<ReturnType<typeof prepareWindowRounding>> | null = null;
  const issues = [...p.result.issues];
  try {
    ledger = await prepareWindowRounding(
      ctx,
      intent.personId,
      p.result.lines,
      options.headOverrides
    );
  } catch (error) {
    if (!(error instanceof PayrollCalculationError)) throw error;
    issues.push({
      code: error.code,
      severity: 'blocker',
      date: null,
      sourceId: null,
      lineKey: null,
    });
  }
  const lines: Array<Extract<PayrollWindowsLine, { kind: 'calculated' }>> =
    ledger?.lines ??
    p.result.lines.map((line) => ({ ...line, windowRounding: null }));
  let totals = null;
  if (!issues.length && ledger) {
    try {
      totals = windowTotals(
        lines,
        p.base.allocations.reduce((n, a) => n + a.amountCents, 0)
      );
    } catch (error) {
      if (!(error instanceof PayrollCalculationError)) throw error;
      issues.push({
        code: error.code,
        severity: 'blocker',
        date: null,
        sourceId: null,
        lineKey: null,
      });
    }
  }
  const roundingBasisFingerprint =
    ledger?.fingerprint ?? hash({ blocked: true });
  const sourceFingerprint = hash({
    businessSources: p.sourceFingerprint,
    roundingBasisFingerprint,
  });
  const result = {
    ...p.result,
    totals,
    lines,
    issues,
    deferredAllowances: p.result.deferredAllowances ?? [],
  };
  const source = {
    ...p.source,
    baseSourceFingerprint: p.sourceFingerprint,
    roundingBasisFingerprint,
  };
  boundedJson({ input: intent, source, result });
  return {
    ...p,
    result,
    source,
    sourceFingerprint,
    ledger,
    windowIntent: intent,
    guards: () => [...p.guards(), ...(ledger?.guards() ?? [])],
    preview(
      linePage = 1,
      sourcePage = 1,
      deferredPage = 1,
      pageSize = 20
    ): PayrollWindowsPreview {
      return {
        representation: 'payroll_windows_v2',
        status: totals ? 'ready' : 'blocked',
        personId: intent.personId,
        period: windowPeriod(
          intent,
          p.base.company.timezone,
          payroll?.windowId ?? null
        ),
        sourceFingerprint,
        intentFingerprint: p.intentFingerprint,
        sourceCurrent: true,
        totals,
        lines: pageOf(lines, linePage, pageSize),
        sources: pageOf(result.sources, sourcePage, pageSize),
        deferredAllowances: pageOf(
          result.deferredAllowances,
          deferredPage,
          pageSize
        ),
        roundingBasisFingerprint,
        provenanceCount: result.provenances.length,
        sliceCount: result.slices.length,
        deductionCoverage: result.deductionCoverage,
        issues,
        canCreate: !!totals && ctx.permissions.includes('payroll.write'),
      };
    },
  };
}
export type PreparedPayrollWindowSources = Awaited<
  ReturnType<typeof preparePayrollWindowSources>
>;
