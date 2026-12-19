import { useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import type {
  PayrollSettlementConfiguration,
  PayrollSettlementScope,
} from '@/config/hr/payroll-settlement';
import { ApiError } from '@/lib/api-client';
import { getLocale } from '@/paraglide/runtime.js';
import { Button, buttonVariants } from '@/components/ui/button';

import { at } from '../payroll-adjustments/common';
import { PayrollBatchCandidates } from './batch-candidates';
import { Empty, pt, QueryBody, Select } from './common';
import { PayrollComparison } from './comparison';
import { PayrollDetail } from './detail';
import { importText } from './import-copy';
import { PayrollImportPreview } from './import-preview';
import { PayrollList } from './list';
import { PaymentReviewPanel } from './payment-review-candidate';
import { PayrollPolicies } from './policies';
import { PayrollPreview } from './preview';
import {
  PayrollOperations,
  usePayrollQuery,
  type PayrollContext,
} from './use-payroll';

export interface PayrollSelection {
  view: string;
  id: string;
  scope?: PayrollSettlementScope;
}
export function CompanyPayroll({
  ctx,
  initial,
  onSelection,
}: {
  ctx: PayrollContext;
  initial: PayrollSelection;
  onSelection: (v: PayrollSelection) => void;
}) {
  const q = usePayrollQuery<PayrollSettlementConfiguration>(
      ctx,
      'configuration'
    ),
    [selection, setSelection] = useState(initial),
    [generation, setGeneration] = useState(0),
    [batchChoice, setBatchChoice] = useState<{
      userId: string;
      companyId: string;
      personId: string;
      name: string;
      startOn: string;
      endOn: string;
    } | null>(null);
  const open = (view: string, id = '', scope = selection.scope) => {
    if (
      typeof window !== 'undefined' &&
      !window.dispatchEvent(
        new Event('hr:workspace-draft-navigation', { cancelable: true })
      )
    )
      return;
    const v = { view, id, scope };
    setSelection(v);
    setGeneration((n) => n + 1);
    onSelection(v);
  };
  const active = !!q.data && !q.error && !q.isFetching;
  const lost =
    q.error instanceof ApiError &&
    q.error.responseValidated &&
    [401, 403, 404].includes(q.error.httpStatus ?? 0);
  return (
    <PayrollOperations
      ctx={ctx}
      canWrite={
        active &&
        !!q.data &&
        (q.data.canCreate ||
          q.data.canManagePolicies ||
          q.data.canApprove ||
          q.data.canPublish ||
          q.data.canReadMine)
      }
      accessLost={lost}
      onRecovered={(_a, r) =>
        r.entity === 'policy'
          ? open('policies', r.id)
          : open('detail', r.reopenedPayrollId ?? r.payrollId ?? r.id)
      }
    >
      <QueryBody query={q}>
        {(config) => {
          if (!config.canReadManagement && !config.canReadMine)
            return <Empty>{pt('notAllowed')}</Empty>;
          const scope: PayrollSettlementScope =
            selection.scope === 'mine' && config.canReadMine
              ? 'mine'
              : config.canReadManagement
                ? 'management'
                : 'mine';
          return (
            <div className="space-y-5">
              <nav className="flex flex-wrap gap-2" aria-label={pt('title')}>
                <Button
                  variant="outline"
                  onClick={() => open('list', '', scope)}
                >
                  {pt('list')}
                </Button>
                {config.canReadManagement && (
                  <Button
                    variant="outline"
                    onClick={() => open('comparison', '', 'management')}
                  >
                    {(
                      {
                        en: 'Compare payroll',
                        zh: '工资比较',
                        bn: 'বেতন তুলনা',
                        ms: 'Bandingkan gaji',
                        th: 'เปรียบเทียบเงินเดือน',
                        hi: 'वेतन तुलना',
                        my: 'လစာ နှိုင်းယှဉ်ချက်',
                        ta: 'ஊதிய ஒப்பீடு',
                      } as Record<string, string>
                    )[getLocale()] ?? 'Compare payroll'}
                  </Button>
                )}
                {config.canCreate && (
                  <Button
                    onClick={() => {
                      setBatchChoice(null);
                      open('new', '', 'management');
                    }}
                  >
                    {pt('newPayroll')}
                  </Button>
                )}
                {config.canCreate && config.canReadManagement && (
                  <Button
                    variant="outline"
                    onClick={() => open('batchCandidates', '', 'management')}
                  >
                    {pt('batchCandidateTitle')}
                  </Button>
                )}
                {config.canCreate && config.canReadManagement && (
                  <Button
                    variant="outline"
                    onClick={() => open('importPreview', '', 'management')}
                  >
                    {importText('title')}
                  </Button>
                )}
                {config.canManagePolicies && (
                  <Button
                    variant="outline"
                    onClick={() => open('policies', '', 'management')}
                  >
                    {pt('policies')}
                  </Button>
                )}
                <Button variant="outline" onClick={() => void q.refetch()}>
                  {pt('refresh')}
                </Button>
                <Link
                  href={
                    '/hr-payroll-adjustments?' +
                    new URLSearchParams({ companyId: ctx.companyId, scope })
                  }
                  className={buttonVariants({ variant: 'outline' })}
                >
                  {at('openAdjustments')}
                </Link>
              </nav>
              {config.canReadManagement && scope === 'management' && (
                <PaymentReviewPanel
                  openPayroll={(id) => open('detail', id, 'management')}
                />
              )}
              {config.canReadMine && config.canReadManagement && (
                <Select
                  label="scope"
                  value={scope}
                  onChange={(s) =>
                    open('list', '', s as PayrollSettlementScope)
                  }
                >
                  <option value="management">{pt('management')}</option>
                  <option value="mine">{pt('mine')}</option>
                </Select>
              )}
              {selection.view === 'importPreview' &&
              config.canCreate &&
              config.canReadManagement &&
              scope === 'management' ? (
                <PayrollImportPreview
                  key={ctx.userId + ':' + ctx.companyId + ':' + generation}
                  ctx={ctx}
                />
              ) : selection.view === 'comparison' &&
                config.canReadManagement &&
                scope === 'management' ? (
                <PayrollComparison
                  ctx={ctx}
                  open={(id) => open('detail', id, 'management')}
                />
              ) : selection.view === 'batchCandidates' &&
                config.canCreate &&
                config.canReadManagement &&
                scope === 'management' ? (
                <PayrollBatchCandidates
                  key={ctx.userId + ':' + ctx.companyId + ':' + generation}
                  ctx={ctx}
                  onPrepare={(choice) => {
                    setBatchChoice({
                      ...choice,
                      userId: ctx.userId,
                      companyId: ctx.companyId,
                    });
                    open('new', choice.personId, 'management');
                  }}
                />
              ) : selection.view === 'new' && config.canCreate ? (
                <PayrollPreview
                  key={ctx.userId + ':' + ctx.companyId + ':' + generation}
                  ctx={ctx}
                  config={config}
                  preselected={
                    batchChoice?.companyId === ctx.companyId &&
                    batchChoice.userId === ctx.userId &&
                    batchChoice.personId === selection.id
                      ? batchChoice
                      : undefined
                  }
                  onClose={() => open('list', '', scope)}
                />
              ) : selection.view === 'policies' && config.canManagePolicies ? (
                <PayrollPolicies
                  key={generation}
                  ctx={ctx}
                  initialId={selection.id}
                />
              ) : selection.view === 'detail' && selection.id ? (
                <PayrollDetail
                  key={selection.id + ':' + generation + ':' + scope}
                  ctx={ctx}
                  config={config}
                  id={selection.id}
                  scope={scope}
                  open={(id) => open('detail', id, scope)}
                />
              ) : (
                <PayrollList
                  key={scope}
                  ctx={ctx}
                  scope={scope}
                  open={(id) => open('detail', id, scope)}
                />
              )}
            </div>
          );
        }}
      </QueryBody>
    </PayrollOperations>
  );
}
