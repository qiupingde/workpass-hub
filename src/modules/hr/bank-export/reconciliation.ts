import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import {
  hrPayrollPaymentBatch,
  hrPayrollPaymentItem,
  type HrPayrollPaymentBatch,
  type HrPayrollPaymentItem,
} from '@/config/db/hr-bank-export-schema';
import {
  hrPayment,
  hrPayroll,
  type HrPayment,
  type HrPayroll,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { HrError } from '../core';
import { paymentTenantClock } from '../core/payment-clock';
import { prepareCashTransition } from '../payroll-adjustments/financial';
import { payrollHasNoExpenseClaims } from '../payroll-settlement/claim-payment-guard';
import { prepareClaimPayrollCash } from '../payroll-settlement/claim-payroll-cash';
import { authorize, claim, metadata, persist, scopedRow } from './persistence';

/** Correct an accounting entry while retaining the unresolved bank reservation.
 * This does not assert a bank return, cancel an instruction or send another payment. */
export async function reopenReconciliation(
  ctx: HrContext,
  raw: Record<string, unknown>,
  key: string,
  fingerprint: string,
  sessionId?: string
) {
  await authorize(ctx, 'payment.write');
  const id = z.string().min(1).max(100),
    version = z.number().int().positive();
  const data = z
    .object({
      id,
      version,
      itemId: id,
      itemVersion: version,
      occurredOn: z.iso.date(),
      reason: z.string().trim().min(1).max(200),
      evidenceReference: z.string().trim().min(1).max(200),
      idempotencyKey: z.string().min(8).max(120),
    })
    .strict()
    .parse(raw);
  const clock = await paymentTenantClock(ctx.companyId);
  if (data.occurredOn > clock.day)
    throw new HrError('Correction date cannot be in the future');
  const batch = await scopedRow<HrPayrollPaymentBatch>(
    ctx,
    hrPayrollPaymentBatch,
    data.id
  );
  const item = await scopedRow<HrPayrollPaymentItem>(
    ctx,
    hrPayrollPaymentItem,
    data.itemId
  );
  if (
    !['submitted', 'cancelled'].includes(batch.status) ||
    item.batchId !== batch.id ||
    item.status !== 'posted' ||
    !item.paymentId
  )
    throw new HrError(
      'Only a recorded item in a submitted or cancelled batch can reopen reconciliation'
    );
  const payment = await scopedRow<HrPayment>(ctx, hrPayment, item.paymentId);
  if (data.occurredOn < payment.paidOn)
    throw new HrError(
      'Reversal date cannot be before the original payment date.'
    );
  const payroll = await scopedRow<HrPayroll>(ctx, hrPayroll, item.payrollId);
  if (payroll.currency !== 'SGD' || payment.currency !== 'SGD')
    throw new HrError(
      'Bank-linked payroll and payment currency must be SGD.',
      409
    );
  if (
    payment.status !== 'posted' ||
    payment.kind !== 'payroll_payment' ||
    payment.payrollId !== item.payrollId ||
    payment.amountCents !== item.amountCents
  )
    throw new HrError('Bank-linked payment does not match the recorded item');
  const reversalId = getUuid();
  const reimbursement = await prepareClaimPayrollCash(
    ctx,
    payroll,
    item.amountCents,
    payment.id,
    'reverse',
    data.reason,
    reversalId
  );
  const financial = await prepareCashTransition(
    ctx,
    [
      {
        payrollId: payroll.id,
        paidDelta: -item.amountCents,
        reservedDelta: item.amountCents,
      },
    ],
    'bank.reopen',
    reversalId
  );
  return persist(
    ctx,
    'batch.reopenReconciliation',
    key,
    fingerprint,
    { id: batch.id, itemId: item.id, paymentId: reversalId },
    (q) => [
      clock.guard,
      ...(reimbursement?.guards() ?? []),
      claim(
        ctx,
        hrPayrollPaymentBatch,
        batch.id,
        data.version,
        eq(hrPayrollPaymentBatch.status, batch.status)
      ),
      claim(
        ctx,
        hrPayrollPaymentItem,
        item.id,
        data.itemVersion,
        and(
          eq(hrPayrollPaymentItem.status, 'posted'),
          eq(hrPayrollPaymentItem.paymentId, payment.id)
        )
      ),
      claim(
        ctx,
        hrPayment,
        payment.id,
        payment.version,
        and(
          eq(hrPayment.status, 'posted'),
          eq(hrPayment.currency, 'SGD'),
          sql`${hrPayment.paidOn} <= ${data.occurredOn}`
        )
      ),
      claim(
        ctx,
        hrPayroll,
        payroll.id,
        payroll.version,
        and(
          eq(hrPayroll.status, 'approved'),
          eq(hrPayroll.currency, 'SGD'),
          reimbursement ? sql`1` : payrollHasNoExpenseClaims(ctx, payroll.id),
          sql`${hrPayroll.paidCents}>=${item.amountCents}`
        )
      ),
      ...(reimbursement?.steps(q) ?? []),
      q
        .update(hrPayment)
        .set({
          status: 'reversed',
          version: sql`${hrPayment.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayment.id, payment.id)),
      q.insert(hrPayment).values({
        id: reversalId,
        companyId: ctx.companyId,
        personId: item.personId,
        payrollId: item.payrollId,
        kind: 'payroll_reversal',
        amountCents: item.amountCents,
        currency: 'SGD',
        paidOn: data.occurredOn,
        method: 'bank',
        reference: payment.reference,
        reason: `Reopen bank reconciliation: ${data.reason}; evidence: ${data.evidenceReference}`,
        reversesPaymentId: payment.id,
        ...metadata(ctx),
      }),
      q
        .update(hrPayroll)
        .set({
          paidCents: sql`${hrPayroll.paidCents}-${item.amountCents}`,
          bankReservedCents: sql`${hrPayroll.bankReservedCents}+${item.amountCents}`,
          version: sql`${hrPayroll.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayroll.id, payroll.id)),
      q
        .update(hrPayrollPaymentItem)
        .set({
          status: 'reserved',
          paymentId: null,
          paidOn: null,
          bankReference: null,
          resultEvidence: null,
          reconciledAt: null,
          reconciledBy: null,
          version: sql`${hrPayrollPaymentItem.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollPaymentItem.id, item.id)),
      q
        .update(hrPayrollPaymentBatch)
        .set({
          version: sql`${hrPayrollPaymentBatch.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollPaymentBatch.id, batch.id)),
    ],
    {
      personId: item.personId,
      before: {
        status: 'posted',
        paymentId: payment.id,
        bankReference: item.bankReference,
        resultEvidence: item.resultEvidence,
      },
      after: {
        status: 'reserved',
        reversalId,
        reservedCents: item.amountCents,
      },
      reason: `${data.reason} | ${data.evidenceReference}`,
    },
    financial,
    sessionId
  );
}

/**
 * Record what the bank did to one instruction without touching the rest of the
 * batch: `bank_rejected` releases an unpaid reservation the bank refused, and
 * `bank_returned` reverses a posted payment whose money came back. Either way
 * the item ends `released` with its disposition, the batch keeps its status, and
 * the payroll becomes payable again for a new instruction.
 */
export async function releaseItem(
  ctx: HrContext,
  raw: Record<string, unknown>,
  key: string,
  fingerprint: string,
  sessionId?: string
) {
  await authorize(ctx, 'payment.write');
  const id = z.string().min(1).max(100),
    version = z.number().int().positive(),
    text = z.string().trim().min(1).max(200);
  const data = z
    .object({
      id,
      version,
      itemId: id,
      itemVersion: version,
      outcome: z.enum(['bank_rejected', 'bank_returned']),
      occurredOn: z.iso.date(),
      reason: text,
      evidenceReference: text,
      idempotencyKey: z.string().min(8).max(120),
    })
    .strict()
    .parse(raw);
  const clock = await paymentTenantClock(ctx.companyId);
  if (data.occurredOn > clock.day)
    throw new HrError('Recorded bank outcome date cannot be in the future');
  const batch = await scopedRow<HrPayrollPaymentBatch>(
    ctx,
    hrPayrollPaymentBatch,
    data.id
  );
  const item = await scopedRow<HrPayrollPaymentItem>(
    ctx,
    hrPayrollPaymentItem,
    data.itemId
  );
  if (!['submitted', 'cancelled'].includes(batch.status))
    throw new HrError(
      'Record bank submission before recording a bank rejection or return'
    );
  const returned = data.outcome === 'bank_returned';
  if (
    item.batchId !== batch.id ||
    item.status !== (returned ? 'posted' : 'reserved') ||
    (returned && !item.paymentId)
  )
    throw new HrError(
      returned
        ? 'Only a recorded item in this batch can be marked as returned by the bank'
        : 'Only an unpaid item in this batch can be marked as rejected by the bank'
    );
  const payroll = await scopedRow<HrPayroll>(ctx, hrPayroll, item.payrollId);
  const payment = returned
    ? await scopedRow<HrPayment>(ctx, hrPayment, item.paymentId!)
    : undefined;
  if (payroll.currency !== 'SGD' || (payment && payment.currency !== 'SGD'))
    throw new HrError(
      'Bank-linked payroll and payment currency must be SGD.',
      409
    );
  if (payment && data.occurredOn < payment.paidOn)
    throw new HrError(
      'Reversal date cannot be before the original payment date.'
    );
  if (
    payment &&
    (payment.status !== 'posted' ||
      payment.kind !== 'payroll_payment' ||
      payment.payrollId !== item.payrollId ||
      payment.amountCents !== item.amountCents)
  )
    throw new HrError('Bank-linked payment does not match the recorded item');
  const reversalId = getUuid();
  const reimbursement = returned
    ? await prepareClaimPayrollCash(
        ctx,
        payroll,
        item.amountCents,
        payment!.id,
        'reverse',
        data.reason,
        reversalId
      )
    : await prepareClaimPayrollCash(
        ctx,
        payroll,
        item.amountCents,
        item.id,
        'pay',
        '',
        item.id,
        'bank_release'
      );
  const financial = await prepareCashTransition(
    ctx,
    [
      {
        payrollId: payroll.id,
        paidDelta: returned ? -item.amountCents : 0,
        reservedDelta: returned ? 0 : -item.amountCents,
      },
    ],
    returned ? 'bank.return' : 'bank.reject',
    returned ? reversalId : item.id
  );
  const evidence = `${data.reason}; evidence: ${data.evidenceReference}`;
  return persist(
    ctx,
    'batch.releaseItem',
    key,
    fingerprint,
    {
      id: batch.id,
      itemId: item.id,
      ...(returned ? { paymentId: reversalId } : {}),
    },
    (q) => [
      clock.guard,
      ...(reimbursement?.guards() ?? []),
      ...(returned ? (reimbursement?.steps(q) ?? []) : []),
      claim(
        ctx,
        hrPayrollPaymentBatch,
        batch.id,
        data.version,
        eq(hrPayrollPaymentBatch.status, batch.status)
      ),
      claim(
        ctx,
        hrPayrollPaymentItem,
        item.id,
        data.itemVersion,
        eq(hrPayrollPaymentItem.status, item.status)
      ),
      claim(
        ctx,
        hrPayroll,
        payroll.id,
        payroll.version,
        and(
          eq(hrPayroll.status, 'approved'),
          eq(hrPayroll.currency, 'SGD'),
          reimbursement ? sql`1` : payrollHasNoExpenseClaims(ctx, payroll.id),
          returned
            ? sql`${hrPayroll.paidCents}>=${item.amountCents}`
            : sql`${hrPayroll.bankReservedCents}>=${item.amountCents}`
        )
      ),
      ...(payment
        ? [
            claim(
              ctx,
              hrPayment,
              payment.id,
              payment.version,
              and(
                eq(hrPayment.status, 'posted'),
                eq(hrPayment.currency, 'SGD'),
                sql`${hrPayment.paidOn} <= ${data.occurredOn}`
              )
            ),
            q
              .update(hrPayment)
              .set({
                status: 'reversed',
                version: sql`${hrPayment.version}+1`,
                updatedAt: Date.now(),
              })
              .where(eq(hrPayment.id, payment.id)),
            q.insert(hrPayment).values({
              id: reversalId,
              companyId: ctx.companyId,
              personId: item.personId,
              payrollId: item.payrollId,
              kind: 'payroll_reversal',
              amountCents: item.amountCents,
              currency: 'SGD',
              paidOn: data.occurredOn,
              method: 'bank',
              reference: payment.reference,
              reason: `Bank returned payment: ${evidence}`,
              reversesPaymentId: payment.id,
              ...metadata(ctx),
            }),
          ]
        : []),
      q
        .update(hrPayroll)
        .set({
          ...(returned
            ? { paidCents: sql`${hrPayroll.paidCents}-${item.amountCents}` }
            : {
                bankReservedCents: sql`${hrPayroll.bankReservedCents}-${item.amountCents}`,
              }),
          version: sql`${hrPayroll.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayroll.id, payroll.id)),
      q
        .update(hrPayrollPaymentItem)
        .set({
          status: 'released',
          releaseDisposition: data.outcome,
          releaseReason: data.reason,
          releaseEvidence: data.evidenceReference,
          releasedAt: Date.now(),
          releasedBy: ctx.userId,
          version: sql`${hrPayrollPaymentItem.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollPaymentItem.id, item.id)),
      q
        .update(hrPayrollPaymentBatch)
        .set({
          version: sql`${hrPayrollPaymentBatch.version}+1`,
          updatedAt: Date.now(),
        })
        .where(eq(hrPayrollPaymentBatch.id, batch.id)),
    ],
    {
      personId: item.personId,
      before: {
        status: item.status,
        paymentId: item.paymentId,
        paidCents: payroll.paidCents,
        reservedCents: payroll.bankReservedCents,
      },
      after: {
        status: 'released',
        disposition: data.outcome,
        amountCents: item.amountCents,
        occurredOn: data.occurredOn,
        ...(returned ? { reversalId } : {}),
      },
      reason: `${data.reason} | ${data.evidenceReference}`,
    },
    financial,
    sessionId
  );
}
