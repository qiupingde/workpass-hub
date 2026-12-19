import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type {
  PayrollAdjustmentConfiguration,
  PayrollAdjustmentScope,
} from '@/config/hr/payroll-adjustments';
import { Button, buttonVariants } from '@/components/ui/button';

import { pt } from '../payroll-settlement/common';
import { AdjustmentActions } from './actions';
import { CashReturnForm } from './cash-returns';
import {
  amount,
  at,
  Effect,
  Issues,
  Notice,
  QueryBody,
  Summary,
  timestamp,
} from './common';
import {
  AdjustmentDetailPages,
  type AdjustmentDetailTab,
} from './detail-pages';
import { AdjustmentPreview } from './preview';
import { Settlement } from './results';
import { useAdjustmentQuery, type AdjustmentContext } from './use-adjustments';

export function AdjustmentDetail({
  ctx,
  config,
  id,
  scope,
}: {
  ctx: AdjustmentContext;
  config: PayrollAdjustmentConfiguration;
  id: string;
  scope: PayrollAdjustmentScope;
}) {
  const [edit, setEdit] = useState(false),
    [tab, setTab] = useState<AdjustmentDetailTab>('lines');
  const q = useAdjustmentQuery(ctx, 'case', { id, scope });
  return (
    <QueryBody query={q}>
      {(value) =>
        edit && value.canRefresh && value.intent ? (
          <AdjustmentPreview
            ctx={ctx}
            config={config}
            originalPayrollId={value.intent.originalPayrollId}
            existing={value}
            onClose={() => setEdit(false)}
          />
        ) : (
          <section
            className="space-y-5"
            key={
              value.id +
              ':' +
              value.calculationId +
              ':' +
              value.publication?.contentVersion
            }
          >
            <header>
              <h2 className="text-xl font-semibold">
                {value.person.name} · {at('revaluation')}
              </h2>
              <p>
                {at('status.' + value.status)} ·{' '}
                {at('status.' + (value.publication?.status ?? 'unpublished'))}
              </p>
            </header>
            <Summary
              rows={[
                [at('coverage'), value.startOn + ' – ' + value.endOn],
                [pt('timezone'), value.timezone],
                [at('postingMonth'), value.postingMonth],
                [at('scheduledPayOn'), value.scheduledPayOn],
                [at('approvedAt'), timestamp(value.approvedAt)],
                [at('calculationRevision'), value.calculationRevision],
              ]}
            />
            <section className="space-y-3 rounded border p-4">
              <h3 className="font-semibold">{at('frozenEffect')}</h3>
              <Effect {...value.effect} />
              <Notice>{at('frozenEffectHelp')}</Notice>
              {value.employeeNote && <p>{value.employeeNote}</p>}
              {scope === 'management' && value.managementReason && (
                <p>
                  {at('managementReason')}: {value.managementReason}
                </p>
              )}
            </section>
            <Issues codes={value.blockerCodes} />
            {value.status === 'draft' && (
              <Notice>{at('independentApproval')}</Notice>
            )}
            <Settlement
              value={value.currentSettlement}
              management={scope === 'management'}
            />
            {scope === 'management' && value.payablePayroll && (
              <section className="space-y-3 rounded border p-4">
                <h3 className="font-semibold">{at('payableRecord')}</h3>
                <p>
                  {at('availableToPay')}:{' '}
                  {amount(value.payablePayroll.availableToPayCents)}
                </p>
                <Link
                  href={
                    '/hr-payroll-settlement?' +
                    new URLSearchParams({
                      companyId: ctx.companyId,
                      id: value.payablePayroll.id,
                    })
                  }
                  className={buttonVariants({ variant: 'outline' })}
                >
                  {at('openPayable')}
                </Link>
              </section>
            )}
            {scope === 'management' && (
              <CashReturnForm
                key={
                  'return:' + value.id + ':' + value.currentSettlement.version
                }
                value={value}
              />
            )}
            <AdjustmentActions
              key={
                'actions:' +
                value.id +
                ':' +
                value.version +
                ':' +
                value.publication?.version
              }
              value={value}
              onRefresh={() => setEdit(true)}
            />
            <nav
              className="flex flex-wrap gap-2"
              aria-label={at('detailSections')}
            >
              {(
                [
                  'lines',
                  'sources',
                  ...(scope === 'management'
                    ? ['publications', 'cashReturns']
                    : []),
                ] as AdjustmentDetailTab[]
              ).map((view) => (
                <Button
                  key={view}
                  variant={view === tab ? 'secondary' : 'outline'}
                  onClick={() => setTab(view)}
                >
                  {at(view)}
                </Button>
              ))}
            </nav>
            {(scope === 'management' ||
              tab === 'lines' ||
              tab === 'sources') && (
              <AdjustmentDetailPages
                key={
                  value.id +
                  ':' +
                  value.calculationId +
                  ':' +
                  tab +
                  ':' +
                  value.currentSettlement.version
                }
                ctx={ctx}
                value={value}
                scope={scope}
                view={tab}
              />
            )}
            <div className="flex flex-wrap gap-2">
              {value.originalPayroll?.canOpenRecord && (
                <Link
                  href={
                    '/hr-payroll-settlement?' +
                    new URLSearchParams({
                      companyId: ctx.companyId,
                      id: value.originalPayroll.id,
                      scope,
                    })
                  }
                  className={buttonVariants({ variant: 'outline' })}
                >
                  {at('openOriginal')}
                </Link>
              )}
              <Button variant="outline" onClick={() => void q.refetch()}>
                {at('refresh')}
              </Button>
            </div>
          </section>
        )
      }
    </QueryBody>
  );
}
