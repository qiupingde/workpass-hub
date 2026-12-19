import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import { hrPayrollPaymentItem } from '@/config/db/hr-bank-export-schema';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAdvanceApproval,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';
import { payrollHasNoExpenseClaims } from '../payroll-settlement/claim-payment-guard';
import { prepareClaimPayrollCash } from '../payroll-settlement/claim-payroll-cash';
import {
  legacyPaymentProofGuard,
  requireLegacyPaymentProof,
} from '../payroll-settlement/legacy-payment-proof';
import { noInternalStagedPayroll } from '../payroll-settlement/staged-public-guard';
import { fullAdvanceCashIsProven } from './advance-cash-guard';
import { paymentTenantClock } from './payment-clock';
import { capturePaymentReviewMode } from './payment-review-mode-candidate';
import {
  cents,
  changed,
  claim,
  Data,
  day,
  event,
  identity,
  idSchema,
  meta,
  note,
  paymentInput,
  payrollLines,
  positiveCents,
  requestKey,
  requiredNote,
  row,
  version,
} from './shared';
import { assignmentGuard } from './time-scope';
import { previousOperation, write } from './write';

export async function paymentCommands(
  ctx: HrContext,
  action: string,
  raw: Data,
  candidateBefore?: (q: any, paymentId: string) => AtomicStep[]
) {
  if (
    candidateBefore &&
    !(
      process.env.NODE_ENV === 'test' &&
      process.env.HR_PAYMENT_REVIEW_CANDIDATE === '1'
    )
  )
    throw new Error('Payment review candidate is unavailable.');
  const changeReason = z
    .string()
    .trim()
    .max(2000)
    .optional()
    .parse(raw.changeReason);
  if (action === 'payment.create') {
    assertPermission(ctx, 'payment.write');
    const data = z
      .object({
        payrollId: idSchema,
        version,
        amountCents: positiveCents,
        paidOn: day,
        ...paymentInput,
      })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const reviewMode = await capturePaymentReviewMode(ctx.companyId);
    if (reviewMode?.enabled && !candidateBefore)
      throw new Error('Independent payment review is required.');
    if (candidateBefore && !reviewMode?.enabled)
      throw new Error('Payment review candidate is unavailable.');
    const clock = await paymentTenantClock(ctx.companyId);
    if (data.paidOn > clock.day)
      throw new Error('Transaction date cannot be in the future.');
    const payroll = await row(ctx, hrPayroll, data.payrollId);
    if (payroll.currency !== 'SGD')
      throw new Error(
        'Currency mismatch or unsupported currency. Review payment records.'
      );
    requireLegacyPaymentProof(payroll);
    const id = getUuid();
    const reimbursement = await prepareClaimPayrollCash(
      ctx,
      payroll,
      data.amountCents,
      id,
      'pay'
    );
    return write(ctx, action, { ...data, changeReason }, { id }, (q) => [
      clock.guard,
      ...(reviewMode ? [reviewMode.guard] : []),
      ...(candidateBefore?.(q, id) ?? []),
      ...(reimbursement?.guards() ?? []),
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists (select 1 from ${hrPayroll} where ${hrPayroll.id}=${payroll.id}
          and ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.version}=${data.version}
          and ${hrPayroll.personId}=${payroll.personId} and ${hrPayroll.status}='approved'
          and ${hrPayroll.currency}='SGD')`,
        message: 'Record changed or is locked. Refresh and try again.',
      }),
      claim(
        ctx,
        hrPayroll,
        payroll.id,
        data.version,
        and(
          eq(hrPayroll.status, 'approved'),
          eq(hrPayroll.currency, 'SGD'),
          legacyPaymentProofGuard(payroll),
          noInternalStagedPayroll(ctx, payroll.id),
          reimbursement ? sql`1` : payrollHasNoExpenseClaims(ctx, payroll.id),
          sql`${hrPayroll.paidCents} + ${hrPayroll.bankReservedCents} + ${data.amountCents} <= ${hrPayroll.grossCents} - ${hrPayroll.otherDeductionsCents} - ${hrPayroll.allocatedCents}`
        )
      ),
      q
        .update(hrPayroll)
        .set({
          ...changed(hrPayroll),
          paidCents: sql`${hrPayroll.paidCents} + ${data.amountCents}`,
        })
        .where(
          and(
            eq(hrPayroll.id, payroll.id),
            eq(hrPayroll.companyId, ctx.companyId)
          )
        ),
      ...(reimbursement?.steps(q) ?? []),
      q.insert(hrPayment).values({
        id,
        companyId: ctx.companyId,
        personId: payroll.personId,
        payrollId: payroll.id,
        kind: 'payroll_payment',
        amountCents: data.amountCents,
        paidOn: data.paidOn,
        method: data.method,
        reference: data.reference,
        ...meta(ctx),
      }),
      q.insert(hrTimeline).values(
        event(
          ctx,
          payroll.personId,
          action,
          '工资实际付款',
          'payment',
          id,
          data.paidOn,
          {
            payrollId: payroll.id,
            period: payroll.period,
            amountCents: data.amountCents,
            method: data.method,
            reference: data.reference,
          }
        )
      ),
    ]);
  }
  if (action === 'payment.reverse') {
    assertPermission(ctx, 'payment.write');
    const data = identity
      .extend({
        occurredOn: day,
        reason: requiredNote,
        idempotencyKey: requestKey,
      })
      .parse(raw);
    const prior = await previousOperation(ctx, action, {
      ...data,
      changeReason,
    });
    if (prior) return prior;
    const payment = await row(ctx, hrPayment, data.id);
    const clock = payment.payrollId
      ? await paymentTenantClock(ctx.companyId)
      : null;
    if (clock && data.occurredOn > clock.day)
      throw new Error('Transaction date cannot be in the future.');
    if (data.occurredOn < payment.paidOn)
      throw new Error(
        'Reversal date cannot be before the original payment date.'
      );
    if (
      !['payroll_payment', 'advance_refund', 'advance_disbursement'].includes(
        payment.kind
      )
    )
      throw new Error('Only original cash movements can be reversed');
    if (
      payment.reversesPaymentId !== null ||
      !(
        (payment.kind === 'payroll_payment' &&
          payment.payrollId &&
          !payment.advanceId) ||
        (['advance_refund', 'advance_disbursement'].includes(payment.kind) &&
          payment.advanceId &&
          !payment.payrollId)
      )
    )
      throw new Error(
        'Payment record is inconsistent. Review payment records.'
      );
    if (payment.advanceId) assertPermission(ctx, 'advance.write');
    const [bankItem] = await db()
      .select({ id: hrPayrollPaymentItem.id })
      .from(hrPayrollPaymentItem)
      .where(
        and(
          eq(hrPayrollPaymentItem.companyId, ctx.companyId),
          eq(hrPayrollPaymentItem.paymentId, payment.id)
        )
      )
      .limit(1);
    if (bankItem)
      throw new Error(
        'Bank-linked payments require reopening bank reconciliation; generic reversal cannot release an unresolved bank payment.'
      );
    const table = payment.payrollId ? hrPayroll : hrAdvance;
    const parent = await row(
      ctx,
      table,
      payment.payrollId ?? payment.advanceId
    );
    if (payment.currency !== 'SGD' || parent.currency !== 'SGD')
      throw new Error(
        'Currency mismatch or unsupported currency. Review payment records.'
      );
    if (parent.personId !== payment.personId)
      throw new Error(
        'Payment record is inconsistent. Review payment records.'
      );
    const id = getUuid();
    const reimbursement = payment.payrollId
      ? await prepareClaimPayrollCash(
          ctx,
          parent as typeof hrPayroll.$inferSelect,
          payment.amountCents,
          payment.id,
          'reverse',
          data.reason,
          id
        )
      : null;
    return write(ctx, action, { ...data, changeReason }, { id }, (q) => [
      ...(clock ? [clock.guard] : []),
      ...(reimbursement?.guards() ?? []),
      // Anchor the complete pre-read cash and parent facts on the company.
      // A guard whose WHERE targets the cash row alone silently succeeds if
      // that row was deleted or moved to another company after the read.
      guard({
        table: hrCompany,
        column: 'name',
        where: eq(hrCompany.id, ctx.companyId),
        require: sql`exists (select 1 from ${hrPayment} p where p.id=${payment.id}
          and p.company_id=${ctx.companyId} and p.version=${data.version}
          and p.status='posted' and p.person_id=${payment.personId}
          and ${payment.payrollId === null ? sql`p.payroll_id is null` : sql`p.payroll_id=${payment.payrollId}`}
          and ${payment.advanceId === null ? sql`p.advance_id is null` : sql`p.advance_id=${payment.advanceId}`}
          and p.kind=${payment.kind} and p.amount_cents=${payment.amountCents}
          and p.reverses_payment_id is null
          and p.currency='SGD' and p.paid_on=${payment.paidOn}
          and p.method=${payment.method} and p.reference=${payment.reference})
          and exists (select 1 from ${table} where ${table.id}=${parent.id}
            and ${table.companyId}=${ctx.companyId} and ${table.version}=${parent.version}
            and ${table.personId}=${payment.personId}
            and ${table.currency}='SGD')`,
        message: 'Record changed or is locked. Refresh and try again.',
      }),
      claim(
        ctx,
        hrPayment,
        payment.id,
        data.version,
        and(
          eq(hrPayment.status, 'posted'),
          eq(hrPayment.currency, 'SGD'),
          sql`${hrPayment.paidOn} <= ${data.occurredOn}`
        )
      ),
      guard({
        table: hrPayment,
        column: 'companyId',
        where: and(
          eq(hrPayment.id, payment.id),
          eq(hrPayment.companyId, ctx.companyId)
        ),
        require: sql`not exists (select 1 from ${hrPayrollPaymentItem} where ${hrPayrollPaymentItem.paymentId}=${payment.id} and ${hrPayrollPaymentItem.companyId}=${ctx.companyId})`,
        message:
          'Bank-linked payments require reopening bank reconciliation; generic reversal cannot release an unresolved bank payment.',
      }),
      claim(
        ctx,
        table,
        parent.id,
        parent.version,
        and(
          eq(table.currency, 'SGD'),
          payment.payrollId
            ? reimbursement
              ? sql`1`
              : payrollHasNoExpenseClaims(ctx, payment.payrollId)
            : payment.kind === 'advance_disbursement'
              ? and(
                  eq(hrAdvance.status, 'disbursed'),
                  eq(hrAdvance.allocatedCents, 0),
                  eq(hrAdvance.refundedCents, 0)
                )
              : eq(hrAdvance.status, 'disbursed')
        )
      ),
      ...(payment.advanceId
        ? [
            guard({
              table: hrAdvance,
              column: 'reason',
              where: and(
                eq(hrAdvance.id, parent.id),
                eq(hrAdvance.companyId, ctx.companyId)
              ),
              require: and(
                fullAdvanceCashIsProven(data.occurredOn),
                payment.kind === 'advance_disbursement'
                  ? sql`(select count(*) from ${hrPayment} p where p.company_id=${ctx.companyId} and p.advance_id=${parent.id} and p.kind='advance_disbursement' and p.status='posted')=1`
                  : sql`1`
              )!,
              message:
                'Advance payment records do not match the disbursed amount. Review the cash history.',
            }),
          ]
        : []),
      payment.payrollId
        ? q
            .update(hrPayroll)
            .set({
              ...changed(hrPayroll),
              paidCents: sql`${hrPayroll.paidCents} - ${payment.amountCents}`,
            })
            .where(
              and(
                eq(hrPayroll.id, parent.id),
                eq(hrPayroll.companyId, ctx.companyId)
              )
            )
        : q
            .update(hrAdvance)
            .set({
              ...changed(hrAdvance),
              ...(payment.kind === 'advance_disbursement'
                ? {
                    status: sql`case when exists (select 1 from ${hrAdvanceApproval} a where a.company_id=${ctx.companyId} and a.advance_id=${hrAdvance.id} and a.person_id=${hrAdvance.personId} and a.amount_cents=${hrAdvance.amountCents} and a.currency=${hrAdvance.currency} and a.occurred_on=${hrAdvance.occurredOn} and a.advance_reason=${hrAdvance.reason}) then 'approved' else 'draft' end`,
                    disbursedOn: null,
                  }
                : {
                    refundedCents: sql`${hrAdvance.refundedCents} - ${payment.amountCents}`,
                  }),
            })
            .where(
              and(
                eq(hrAdvance.id, parent.id),
                eq(hrAdvance.companyId, ctx.companyId)
              )
            ),
      ...(reimbursement?.steps(q) ?? []),
      q
        .update(hrPayment)
        .set({ ...changed(hrPayment), status: 'reversed' })
        .where(
          and(
            eq(hrPayment.id, payment.id),
            eq(hrPayment.companyId, ctx.companyId)
          )
        ),
      q.insert(hrPayment).values({
        id,
        companyId: ctx.companyId,
        personId: payment.personId,
        payrollId: payment.payrollId,
        advanceId: payment.advanceId,
        kind: payment.payrollId
          ? 'payroll_reversal'
          : payment.kind === 'advance_disbursement'
            ? 'advance_disbursement_reversal'
            : 'advance_refund_reversal',
        amountCents: payment.amountCents,
        paidOn: data.occurredOn,
        method: payment.method,
        reference: payment.reference,
        reason: data.reason,
        reversesPaymentId: payment.id,
        ...meta(ctx),
      }),
      q.insert(hrTimeline).values(
        event(
          ctx,
          payment.personId,
          action,
          '付款记录已冲正',
          'payment',
          id,
          data.occurredOn,
          {
            reversesPaymentId: payment.id,
            payrollId: payment.payrollId,
            advanceId: payment.advanceId,
            amountCents: payment.amountCents,
            reason: data.reason,
          }
        )
      ),
    ]);
  }
  throw new Error('Unsupported HR operations command');
}
