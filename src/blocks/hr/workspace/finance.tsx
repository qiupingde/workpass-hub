import { Link } from '@/core/i18n/navigation';
import { hrSystemText } from '@/lib/hr-display';
import {
  workspacePayrollHref,
  workspacePayrollOutstanding,
  workspacePayrollPeriod,
  workspacePayrollUsesSettlement,
} from '@/lib/hr-payroll-workspace';
import { RecordGrid } from '@/components/hr/record-grid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { amount } from '../payroll-adjustments/common';
import type { FormsModel } from './forms';
import { cents, decimal, key, money, newField, t } from './helpers';
import { Badge, Panel } from './primitives';
import type { WorkspaceState } from './state';
import { FinanceTab } from './types';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  WorkspaceState,
  | 'w'
  | 'applications'
  | 'financeStatus'
  | 'peopleById'
  | 'financeMonth'
  | 'search'
  | 'financeTab'
  | 'setFinanceTab'
  | 'setFinanceStatus'
  | 'setFinanceMonth'
  | 'can'
  | 'setPayrollEdit'
  | 'setSource'
> &
  Pick<ViewHelpersModel, 'Add' | 'personButton' | 'viewButton'> &
  Pick<
    FormsModel,
    | 'advanceForm'
    | 'openForm'
    | 'reverseForm'
    | 'advanceAction'
    | 'payrollForm'
    | 'allocationForm'
    | 'payrollApproval'
    | 'paymentForm'
  >;
export function createFinance(ctx: Context) {
  const {
    w,
    applications,
    financeStatus,
    peopleById,
    financeMonth,
    search,
    financeTab,
    setFinanceTab,
    setFinanceStatus,
    setFinanceMonth,
    can,
    Add,
    advanceForm,
    personButton,
    viewButton,
    openForm,
    reverseForm,
    advanceAction,
    payrollForm,
    setPayrollEdit,
    allocationForm,
    payrollApproval,
    paymentForm,
    setSource,
  } = ctx;
  const renderFinance = (pid?: string) => {
    const advances = (w?.advances ?? []).filter(
      (r) => !pid || r.personId === pid
    );
    const payrolls = (w?.payrolls ?? []).filter(
      (r) => !pid || r.personId === pid
    );
    const allocations = (w?.allocations ?? []).filter(
      (r) => !pid || r.personId === pid
    );
    const payments = (w?.payments ?? []).filter(
      (r) => !pid || r.personId === pid
    );
    const financeRows = <
      T extends { id: string; personId: string; status: string },
    >(
      rows: T[]
    ): T[] =>
      rows.filter((row) => {
        const r = row as T & {
          period?: string;
          paidOn?: string;
          occurredOn?: string;
          payrollId?: string;
          unpaidCents?: number | null;
        };
        const period =
          r.period ||
          r.paidOn?.slice(0, 7) ||
          r.occurredOn?.slice(0, 7) ||
          (w?.payrolls ?? []).find((p) => p.id === r.payrollId)?.period;
        const matchesStatus =
          financeStatus === 'all' ||
          (financeStatus === 'unpaid'
            ? r.status === 'approved' && (r.unpaidCents ?? 0) > 0
            : financeStatus === 'paid'
              ? r.status === 'approved' && r.unpaidCents === 0
              : r.status === financeStatus);
        const person = peopleById.get(r.personId);
        return (
          matchesStatus &&
          (!financeMonth || period === financeMonth) &&
          (!search ||
            JSON.stringify([r, person?.fullName, person?.personnelCode])
              .toLowerCase()
              .includes(search.toLowerCase().trim()))
        );
      });
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap gap-2" aria-label={t('finance')}>
          {(
            ['payrolls', 'advances', 'allocations', 'payments'] as FinanceTab[]
          ).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={financeTab === key ? 'default' : 'outline'}
              aria-pressed={financeTab === key}
              onClick={() => {
                setFinanceTab(key);
                setFinanceStatus('all');
              }}
            >
              {t(key)}
            </Button>
          ))}
          {can('bankExport.read') && (
            <Link
              href={
                '/hr/bank-exports?companyId=' +
                encodeURIComponent(w?.company?.id || '')
              }
              className="hr-action ml-auto inline-flex items-center rounded-md border px-3 py-2 text-sm"
            >
              {t('bankExport.title')}
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            'all',
            ...(financeTab === 'payrolls'
              ? ['draft', 'unpaid', 'paid', 'void']
              : financeTab === 'advances'
                ? ['draft', 'disbursed', 'void']
                : financeTab === 'allocations'
                  ? ['reserved', 'settled', 'reversed']
                  : ['posted', 'reversed']),
          ].map((status) => (
            <Button
              key={status}
              size="sm"
              variant={financeStatus === status ? 'secondary' : 'ghost'}
              aria-pressed={financeStatus === status}
              onClick={() => setFinanceStatus(status)}
            >
              {['all', 'unpaid', 'paid'].includes(status)
                ? t('financeFilter.' + status)
                : t('status.' + status)}
            </Button>
          ))}
          <label className="text-muted-foreground ml-auto flex items-center gap-2 text-xs">
            {t(
              financeTab === 'payrolls' || financeTab === 'allocations'
                ? 'payrollSettlement.postingMonth'
                : 'field.period'
            )}
            <Input
              type="month"
              className="h-9 w-40"
              value={financeMonth}
              onChange={(event) => setFinanceMonth(event.target.value)}
            />
          </label>
          {financeMonth && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setFinanceMonth('')}
            >
              {t('choice.clear')}
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          {t('unpaidPayroll')} {amount(workspacePayrollOutstanding(payrolls))} ·{' '}
          {t('payrollDrafts')}{' '}
          {payrolls.filter((p) => p.status === 'draft').length}
        </p>
        {financeTab === 'advances' && (
          <Panel
            title={t('advances')}
            description={t('advanceHelp')}
            action={
              can('advance.write') && (
                <Add label="newAdvance" onClick={advanceForm} />
              )
            }
          >
            <RecordGrid
              rows={financeRows(advances)}
              emptyText={t('emptyAdvances')}
              columns={[
                {
                  header: t('field.personId'),
                  cell: (a) => (
                    <div>
                      {personButton(a.personId)}
                      <div className="text-muted-foreground mt-1 text-xs">
                        {a.occurredOn} · {hrSystemText(a.reason)}
                      </div>
                    </div>
                  ),
                },
                {
                  header: t('field.amount'),
                  cell: (a) => money(a.amountCents),
                },
                {
                  header: t('reserved'),
                  cell: (a) =>
                    money(
                      (w?.allocations ?? [])
                        .filter(
                          (x) => x.advanceId === a.id && x.status === 'reserved'
                        )
                        .reduce((n, x) => n + x.amountCents, 0)
                    ),
                },
                {
                  header: t('settled'),
                  cell: (a) =>
                    money(
                      (w?.allocations ?? [])
                        .filter(
                          (x) => x.advanceId === a.id && x.status === 'settled'
                        )
                        .reduce((n, x) => n + x.amountCents, 0)
                    ),
                },
                { header: t('refunded'), cell: (a) => money(a.refundedCents) },
                {
                  header: t('remaining'),
                  cell: (a) =>
                    a.status === 'disbursed' &&
                    a.cashEvidenceStatus !== 'verified'
                      ? t('advanceCashReview')
                      : a.status === 'disbursed'
                        ? money(
                            a.amountCents - a.allocatedCents - a.refundedCents
                          )
                        : '—',
                },
                {
                  header: t('field.status'),
                  cell: (a) => <Badge value={a.status} />,
                },
                {
                  header: t('actions'),
                  cell: (a) => (
                    <div className="flex flex-wrap gap-3">
                      {viewButton('advance', a.id)}
                      {a.status === 'draft' &&
                        a.canApprove === true &&
                        can('payroll.approve') && (
                          <button
                            className="hr-action"
                            onClick={() =>
                              openForm(
                                'approveAdvance',
                                [
                                  newField(
                                    'reason',
                                    'reason',
                                    'textarea',
                                    '',
                                    true
                                  ),
                                ],
                                'advance.approve',
                                {
                                  id: a.id,
                                  version: a.version,
                                  idempotencyKey: key(),
                                },
                                undefined,
                                t('advanceApprovalHelp')
                              )
                            }
                          >
                            {t('approve')}
                          </button>
                        )}
                      {a.status === 'draft' && can('advance.write') && (
                        <>
                          <button
                            className="hr-action"
                            onClick={() =>
                              openForm(
                                'editAdvance',
                                [
                                  newField(
                                    'amount',
                                    'amount',
                                    'number',
                                    decimal(a.amountCents),
                                    true
                                  ),
                                  newField(
                                    'occurredOn',
                                    'occurredOn',
                                    'date',
                                    a.occurredOn,
                                    true
                                  ),
                                  newField(
                                    'reason',
                                    'reason',
                                    'textarea',
                                    a.reason,
                                    true
                                  ),
                                ],
                                'advance.save',
                                { id: a.id, version: a.version },
                                (v) => ({
                                  amountCents: cents(v.amount),
                                  occurredOn: v.occurredOn,
                                  reason: v.reason,
                                })
                              )
                            }
                          >
                            {t('edit')}
                          </button>
                          <button
                            className="hr-action"
                            onClick={() => reverseForm('advance.void', a)}
                          >
                            {t('void')}
                          </button>
                        </>
                      )}
                      {a.status === 'approved' && can('advance.write') && (
                        <button
                          className="hr-action"
                          onClick={() => reverseForm('advance.void', a)}
                        >
                          {t('void')}
                        </button>
                      )}
                      {can('advance.write') &&
                        can('payment.write') &&
                        ['approved', 'disbursed'].includes(a.status) &&
                        (a.status === 'approved' ? (
                          <button
                            className="hr-action"
                            onClick={() => advanceAction(a)}
                          >
                            {t('disburse')}
                          </button>
                        ) : (
                          <button
                            className="hr-action"
                            disabled={a.cashEvidenceStatus !== 'verified'}
                            title={
                              a.cashEvidenceStatus !== 'verified'
                                ? t('advanceCashReview')
                                : undefined
                            }
                            onClick={() => advanceAction(a, true)}
                          >
                            {t('refund')}
                          </button>
                        ))}
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        )}
        {financeTab === 'payrolls' && (
          <Panel
            title={t('payrolls')}
            description={t('payrollHelp')}
            action={
              can('payroll.write') && (
                <Add label="newPayroll" onClick={payrollForm} />
              )
            }
          >
            <RecordGrid
              rows={financeRows(payrolls)}
              emptyText={t('emptyPayrolls')}
              columns={[
                {
                  header: t('field.personId'),
                  cell: (p) => personButton(p.personId),
                },
                {
                  header: t('field.period'),
                  cell: (p) => (
                    <div>
                      {workspacePayrollPeriod(p)}
                      {(p.windowId || p.adjustmentCaseId) && (
                        <div className="text-muted-foreground text-xs">
                          {t('payrollSettlement.postingMonth')}: {p.period}
                        </div>
                      )}
                    </div>
                  ),
                },
                { header: t('field.gross'), cell: (p) => money(p.grossCents) },
                {
                  header: t('deductions'),
                  cell: (p) =>
                    money(
                      p.grossCents -
                        (p.netCents ??
                          p.grossCents -
                            p.otherDeductionsCents -
                            p.allocatedCents)
                    ),
                },
                {
                  header: t('netPay'),
                  cell: (p) =>
                    money(
                      p.netCents ??
                        p.grossCents - p.otherDeductionsCents - p.allocatedCents
                    ),
                },
                { header: t('actuallyPaid'), cell: (p) => money(p.paidCents) },
                {
                  header: t('unpaidPayroll'),
                  cell: (p) => amount(p.unpaidCents),
                },
                {
                  header: t('bankExport.reserved'),
                  cell: (p) => money(p.bankReservedCents ?? 0),
                },
                {
                  header: t('field.status'),
                  cell: (p) => <Badge value={p.status} />,
                },
                {
                  header: t('actions'),
                  cell: (p) => (
                    <div className="flex flex-wrap gap-3">
                      {workspacePayrollUsesSettlement(p) ? (
                        <Link
                          className="hr-action"
                          href={workspacePayrollHref(p.companyId, p.id)}
                        >
                          {t('payrollAdjustments.openSettlement')}
                        </Link>
                      ) : (
                        <>
                          {viewButton('payroll', p.id)}
                          <a
                            className="hr-action"
                            href={
                              '/api/hr/payslip?companyId=' +
                              encodeURIComponent(p.companyId) +
                              '&id=' +
                              encodeURIComponent(p.id)
                            }
                            target="_blank"
                            rel="noreferrer"
                          >
                            {t('payslip')}
                          </a>
                          {p.status === 'draft' && can('payroll.write') && (
                            <button
                              className="hr-action"
                              onClick={() => setPayrollEdit(p)}
                            >
                              {t('edit')}
                            </button>
                          )}
                          {p.status === 'draft' && can('payroll.write') && (
                            <button
                              className="hr-action"
                              onClick={() => allocationForm(p)}
                            >
                              {t('allocate')}
                            </button>
                          )}
                          {p.status === 'draft' && p.canApprove && (
                            <button
                              className="hr-action"
                              onClick={() => payrollApproval(p)}
                            >
                              {t('approve')}
                            </button>
                          )}
                          {p.status === 'approved' &&
                            can('payment.write') &&
                            // unpaidCents is the server's current obligation, including adjustment lineage.
                            (p.unpaidCents ?? 0) >
                              (p.bankReservedCents ?? 0) && (
                              <button
                                className="hr-action"
                                onClick={() => paymentForm(p)}
                              >
                                {t('pay')}
                              </button>
                            )}
                          {p.status !== 'void' &&
                            can('payroll.approve') &&
                            p.paidCents === 0 &&
                            (p.bankReservedCents ?? 0) === 0 && (
                              <button
                                className="hr-action"
                                onClick={() => reverseForm('payroll.void', p)}
                              >
                                {t('void')}
                              </button>
                            )}
                        </>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        )}
        {financeTab === 'allocations' && (
          <Panel title={t('allocations')} description={t('allocationHelp')}>
            <RecordGrid
              rows={financeRows(allocations)}
              emptyText={t('emptyAllocations')}
              columns={[
                {
                  header: t('field.personId'),
                  cell: (r) => personButton(r.personId),
                },
                {
                  header: t('field.advanceId'),
                  cell: (r) => (
                    <button
                      className="hr-action"
                      onClick={() =>
                        setSource({ type: 'advance', id: r.advanceId })
                      }
                    >
                      {w?.advances.find((a) => a.id === r.advanceId)?.reason ||
                        r.advanceId.slice(-8)}
                    </button>
                  ),
                },
                {
                  header: t('field.payrollId'),
                  cell: (r) => {
                    const payroll = w?.payrolls.find(
                      (p) => p.id === r.payrollId
                    );
                    return payroll &&
                      workspacePayrollUsesSettlement(payroll) ? (
                      <Link
                        className="hr-action"
                        href={workspacePayrollHref(
                          payroll.companyId,
                          payroll.id
                        )}
                      >
                        {workspacePayrollPeriod(payroll)}
                      </Link>
                    ) : (
                      <button
                        className="hr-action"
                        onClick={() =>
                          setSource({ type: 'payroll', id: r.payrollId })
                        }
                      >
                        {payroll?.period || r.payrollId.slice(-8)}
                      </button>
                    );
                  },
                },
                {
                  header: t('field.amount'),
                  cell: (r) => money(r.amountCents),
                },
                {
                  header: t('field.status'),
                  cell: (r) => <Badge value={r.status} />,
                },
                {
                  header: t('actions'),
                  cell: (r) => (
                    <div className="flex gap-3">
                      {viewButton('allocation', r.id)}
                      {r.status === 'reserved' && can('payroll.write') && (
                        <button
                          className="hr-action"
                          onClick={() => reverseForm('payroll.unallocate', r)}
                        >
                          {t('reverse')}
                        </button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        )}
        {financeTab === 'payments' && (
          <Panel title={t('payments')} description={t('paymentHelp')}>
            <RecordGrid
              rows={financeRows(payments)}
              emptyText={t('emptyPayments')}
              columns={[
                { header: t('field.paidOn'), cell: (r) => r.paidOn },
                {
                  header: t('field.personId'),
                  cell: (r) => personButton(r.personId),
                },
                {
                  header: t('field.kind'),
                  cell: (r) => t('payment.' + r.kind),
                },
                {
                  header: t('field.amount'),
                  cell: (r) => money(r.amountCents),
                },
                {
                  header: t('field.method'),
                  cell: (r) => t('status.' + r.method),
                },
                {
                  header: t('field.paymentReference'),
                  cell: (r) => r.reference || '—',
                },
                {
                  header: t('field.status'),
                  cell: (r) => <Badge value={r.status} />,
                },
                {
                  header: t('actions'),
                  cell: (r) => (
                    <div className="flex flex-wrap gap-3">
                      {viewButton('payment', r.id)}
                      {can('payment.write') &&
                        r.status === 'posted' &&
                        !r.reversesPaymentId && (
                          <button
                            className="hr-action"
                            onClick={() => reverseForm('payment.reverse', r)}
                          >
                            {t('reverse')}
                          </button>
                        )}
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        )}
      </div>
    );
  };
  return { renderFinance };
}
export type FinanceModel = ReturnType<typeof createFinance>;
