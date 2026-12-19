import type { HrAdvance, HrPayroll } from '@/config/db/hr-operations-schema';
import { type FormField } from '@/components/hr/record-form';

import type { CommonFormsModel } from './CommonForms';
import type { Context } from './form-context';
import {
  cents,
  decimal,
  key,
  money,
  newField,
  opts,
  t,
  today,
} from './helpers';

export function createFinanceForms(ctx: Context & CommonFormsModel) {
  const {
    setForm,
    applications,
    run,
    setCompanyId,
    w,
    personId,
    pf,
    memberField,
    appField,
    siteOptions,
    setPayrollEdit,
    openForm,
    companyForm,
    companyEditForm,
  } = ctx;
  const advanceForm = () =>
    openForm(
      'newAdvance',
      [
        pf(),
        newField('amount', 'amount', 'number', '', true),
        newField('occurredOn', 'occurredOn', 'date', today(), true),
        newField('reason', 'reason', 'textarea', '', true),
      ],
      'advance.create',
      { idempotencyKey: key() },
      (v) => {
        const { amount, ...rest } = v;
        return { ...rest, amountCents: cents(amount) };
      }
    );
  const methodField: FormField = {
    name: 'method',
    label: t('field.method'),
    value: 'bank',
    options: opts(['bank', 'cash', 'paynow', 'other']),
    required: true,
  };
  const advanceAction = (a: HrAdvance, refund = false) =>
    openForm(
      refund ? 'refundAdvance' : 'disburseAdvance',
      [
        ...(refund
          ? [
              newField('amount', 'amount', 'number', '', true),
              newField('reason', 'reason', 'textarea', '', true),
            ]
          : []),
        newField('occurredOn', 'paidOn', 'date', today(), true),
        methodField,
        newField('reference', 'paymentReference'),
      ],
      refund ? 'advance.refund' : 'advance.disburse',
      { id: a.id, version: a.version, idempotencyKey: key() },
      (v) => {
        const { amount, ...rest } = v;
        return { ...rest, ...(refund ? { amountCents: cents(amount) } : {}) };
      }
    );
  const payrollForm = () => setPayrollEdit('new');
  const allocationForm = (p: HrPayroll) =>
    openForm(
      'allocateAdvance',
      [
        {
          name: 'advanceId',
          label: t('field.advanceId'),
          options: (w?.advances ?? [])
            .filter(
              (a) =>
                a.personId === p.personId &&
                a.status === 'disbursed' &&
                a.cashEvidenceStatus === 'verified' &&
                a.amountCents - a.allocatedCents - a.refundedCents > 0
            )
            .map((a) => ({
              value: a.id,
              label:
                a.occurredOn +
                ' · ' +
                a.reason +
                ' · ' +
                money(a.amountCents - a.allocatedCents - a.refundedCents),
            })),
          required: true,
        },
        newField('amount', 'amount', 'number', '', true),
      ],
      'payroll.allocate',
      { payrollId: p.id, version: p.version, idempotencyKey: key() },
      (v) => ({
        advanceId: v.advanceId,
        advanceVersion: w?.advances.find((a) => a.id === v.advanceId)?.version,
        amountCents: cents(v.amount),
      }),
      t('allocationHelp')
    );
  const payrollApproval = (p: HrPayroll) =>
    openForm(
      'approvePayroll',
      [newField('ruleReviewNote', 'ruleReviewNote', 'textarea', '', true)],
      'payroll.approve',
      { id: p.id, version: p.version },
      undefined,
      t('manualReviewHelp')
    );
  const paymentForm = (p: HrPayroll) =>
    openForm(
      'newPayment',
      [
        {
          ...newField(
            'amount',
            'amount',
            'number',
            decimal(
              p.grossCents -
                p.otherDeductionsCents -
                p.allocatedCents -
                p.paidCents -
                (p.bankReservedCents ?? 0)
            ),
            true
          ),
          min: '0.01',
          max: decimal(
            p.grossCents -
              p.otherDeductionsCents -
              p.allocatedCents -
              p.paidCents -
              (p.bankReservedCents ?? 0)
          ),
        },
        newField('paidOn', 'paidOn', 'date', today(), true),
        methodField,
        newField('reference', 'paymentReference'),
      ],
      'payment.create',
      { payrollId: p.id, version: p.version, idempotencyKey: key() },
      (v) => {
        const { amount, ...rest } = v;
        return { ...rest, amountCents: cents(amount) };
      },
      t('paymentHelp')
    );
  const reverseForm = (action: string, row: { id: string; version: number }) =>
    openForm(
      action === 'payroll.void' ? 'voidPayroll' : 'reverseRecord',
      [
        newField('reason', 'reason', 'textarea', '', true),
        ...(action === 'payment.reverse'
          ? [newField('occurredOn', 'occurredOn', 'date', today(), true)]
          : []),
      ],
      action,
      {
        id: row.id,
        version: row.version,
        ...(action === 'payment.reverse' ? { idempotencyKey: key() } : {}),
      }
    );
  return {
    advanceForm,
    methodField,
    advanceAction,
    payrollForm,
    allocationForm,
    payrollApproval,
    paymentForm,
    reverseForm,
  };
}
export type FinanceFormsModel = ReturnType<typeof createFinanceForms>;
