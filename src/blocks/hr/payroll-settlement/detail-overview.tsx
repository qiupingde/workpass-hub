import { Link } from '@/core/i18n/navigation';
import type { PayrollSettlementScope } from '@/config/hr/payroll-settlement';
import type { PayrollWindowsDetail } from '@/config/hr/payroll-windows';
import { buttonVariants } from '@/components/ui/button';

import { at } from '../payroll-adjustments/common';
import { PayrollActions } from './actions';
import { pt, Summary, timestamp } from './common';
import { PayrollCurrentPayment } from './current-payment';
import { PublicFinancialSnapshot } from './public-financial';
import { Totals } from './results';
import type { PayrollContext } from './use-payroll';
import { WindowSummary } from './window-fields';

export function PayrollDetailOverview({
  value: d,
  ctx,
  scope,
  onRefresh,
}: {
  value: PayrollWindowsDetail;
  ctx: PayrollContext;
  scope: PayrollSettlementScope;
  onRefresh: () => void;
}) {
  return (
    <div className="space-y-5">
      <Totals value={d.totals} />
      <PayrollCurrentPayment
        value={d.currentPayment}
        timezone={d.period.timezone}
        legacy={d.period.kind === 'legacy_month'}
      />
      <PublicFinancialSnapshot
        value={d}
        ctx={ctx}
        scope={scope}
        onRefresh={onRefresh}
      />
      <div className="flex flex-wrap gap-3">
        {d.canRevalue && scope === 'management' && (
          <Link
            href={
              '/hr-payroll-adjustments?' +
              new URLSearchParams({
                companyId: ctx.companyId,
                originalPayrollId: d.id,
                scope,
              })
            }
            className={buttonVariants({ variant: 'outline' })}
          >
            {at('revalueOriginal')}
          </Link>
        )}
        {d.adjustmentCaseId && (
          <Link
            href={
              '/hr-payroll-adjustments?' +
              new URLSearchParams({
                companyId: ctx.companyId,
                id: d.adjustmentCaseId,
                scope,
              })
            }
            className={buttonVariants({ variant: 'outline' })}
          >
            {at('openAdjustment')}
          </Link>
        )}
      </div>
      <PayrollActions
        key={d.id + ':' + d.version + ':' + d.publication?.version}
        value={d}
        onRefresh={onRefresh}
      />
      <details className="space-y-3 rounded-xl border p-4">
        <summary className="cursor-pointer leading-6 font-medium">
          {pt('identityDetails')}
        </summary>
        <div className="space-y-5 pt-4">
          <WindowSummary value={d.period} />
          {d.frozenIdentity && (
            <Summary
              rows={[
                [pt('company'), d.frozenIdentity.companyName],
                [pt('person'), d.frozenIdentity.personName],
                [pt('personCode'), d.frozenIdentity.personCode],
                [
                  pt('accountMasked'),
                  d.frozenIdentity.beneficiary?.accountMasked ??
                    pt('notRecorded'),
                ],
                [
                  pt('capturedAt'),
                  timestamp(
                    d.frozenIdentity.beneficiary?.capturedAt,
                    d.period.timezone
                  ),
                ],
              ]}
            />
          )}
          <Summary
            rows={[
              [pt('approvedAt'), timestamp(d.approvedAt, d.period.timezone)],
              [pt('calculationRevision'), d.calculationRevision],
              [
                pt('sourceState'),
                pt(
                  d.sourceCurrent === true
                    ? 'sourceCurrent'
                    : d.sourceCurrent === false
                      ? 'sourceChanged'
                      : 'sourceUnchecked'
                ),
              ],
            ]}
          />
        </div>
      </details>
    </div>
  );
}
