import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrPayrollPaymentItem } from '@/config/db/hr-bank-export-schema';
import { hrCompany, hrTimeline } from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAdvanceApproval,
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertCurrentContext, assertPermission, HrError } from '../core';
import { fullAdvanceCashIsProven } from './advance-cash-guard';
import {
  changed,
  claim,
  day,
  event,
  identity,
  idSchema,
  meta,
  note,
  paymentInput,
  positiveCents,
  requestKey,
  requiredNote,
  row,
  today,
  version,
} from './shared';
import { previousOperation, write } from './write';

/** These experimental writes cannot be called by a production service. The
 * test flag does not establish database isolation; tests still require a
 * separate synthetic database. */
function requireIsolatedInstallmentTest() {
  if (process.env.NODE_ENV !== 'test')
    throw new Error(
      'Staged installment writes are restricted to isolated tests.'
    );
}

// Every reversal must be an exact
// immutable counterpart and every dated refund must be backed by cash by that
// date; same-day operations retain only day precision.
function stagedCashHistory(
  ctx: HrContext,
  advanceId: string | SQL,
  latest: string
) {
  const posted = sql`coalesce((select sum(p.amount_cents) from ${hrPayment} p where p.company_id=${ctx.companyId} and p.advance_id=${advanceId} and p.kind='advance_disbursement' and p.status='posted'),0)`;
  const refunded = sql`coalesce((select sum(p.amount_cents) from ${hrPayment} p where p.company_id=${ctx.companyId} and p.advance_id=${advanceId} and p.kind='advance_refund' and p.status='posted'),0)`;
  const consistent = sql`(
    ${hrAdvance.refundedCents}=${refunded}
    and ${hrAdvance.allocatedCents}=coalesce((select sum(al.amount_cents) from ${hrAllocation} al where al.company_id=${ctx.companyId} and al.advance_id=${advanceId} and al.status in ('reserved','settled')),0)
    and ${posted} >= ${refunded}+${hrAdvance.allocatedCents}
    and not exists (select 1 from ${hrAllocation} al left join ${hrPayroll} pr on pr.id=al.payroll_id and pr.company_id=al.company_id where al.advance_id=${advanceId} and (al.company_id<>${ctx.companyId} or al.person_id<>${hrAdvance.personId} or al.amount_cents<=0 or al.status not in ('reserved','settled','reversed') or pr.id is null or pr.person_id<>${hrAdvance.personId} or pr.currency<>${hrAdvance.currency} or (al.status='reserved' and pr.status<>'draft') or (al.status='settled' and pr.status<>'approved')))
    and exists (select 1 from ${hrAdvanceApproval} a where a.company_id=${ctx.companyId} and a.advance_id=${advanceId} and a.person_id=${hrAdvance.personId} and a.amount_cents=${hrAdvance.amountCents} and a.currency=${hrAdvance.currency} and a.occurred_on=${hrAdvance.occurredOn} and a.advance_reason=${hrAdvance.reason})
    and not exists (
      select 1 from ${hrPayment} p where p.advance_id=${advanceId} and (
        p.company_id<>${ctx.companyId} or p.person_id<>${hrAdvance.personId} or p.currency<>${hrAdvance.currency}
        or p.amount_cents<=0 or length(p.paid_on)<>10 or date(p.paid_on,'+0 days') is not p.paid_on
        or p.paid_on<${hrAdvance.occurredOn} or p.paid_on>${latest}
        or not (
          (p.kind in ('advance_disbursement','advance_refund') and p.status='posted' and p.reverses_payment_id is null)
          or (p.kind in ('advance_disbursement','advance_refund') and p.status='reversed' and p.reverses_payment_id is null and exists (
            select 1 from ${hrPayment} r where r.reverses_payment_id=p.id and r.kind=p.kind||'_reversal' and r.status='posted' and r.company_id=p.company_id and r.advance_id=p.advance_id and r.person_id=p.person_id and r.currency=p.currency and r.amount_cents=p.amount_cents and r.paid_on>=p.paid_on))
          or (p.kind in ('advance_disbursement_reversal','advance_refund_reversal') and p.status='posted' and exists (
            select 1 from ${hrPayment} original where original.id=p.reverses_payment_id and p.kind=original.kind||'_reversal' and original.kind in ('advance_disbursement','advance_refund') and original.status='reversed' and original.company_id=p.company_id and original.advance_id=p.advance_id and original.person_id=p.person_id and original.currency=p.currency and original.amount_cents=p.amount_cents and p.paid_on>=original.paid_on))
        )
      )
    )
    and not exists (
      select 1 from ${hrPayment} r where r.company_id=${ctx.companyId} and r.advance_id=${advanceId} and r.kind='advance_refund' and r.status='posted'
      and (select coalesce(sum(c.amount_cents),0) from ${hrPayment} c where c.company_id=${ctx.companyId} and c.advance_id=${advanceId} and c.kind='advance_disbursement' and c.status='posted' and c.paid_on<=r.paid_on)
          < (select coalesce(sum(x.amount_cents),0) from ${hrPayment} x where x.company_id=${ctx.companyId} and x.advance_id=${advanceId} and x.kind='advance_refund' and x.status='posted' and x.paid_on<=r.paid_on)
    )
    and ${posted}<=${hrAdvance.amountCents}
    and ((
      ${hrAdvance.status}='approved' and ${posted}=0 and ${hrAdvance.disbursedOn} is null
      and not exists (select 1 from ${hrPayment} p where p.advance_id=${advanceId})
    ) or (
      ${hrAdvance.status}='installment_reversed' and ${posted}=0 and ${hrAdvance.disbursedOn} is null
    ) or (
      ${hrAdvance.status} in ('installment_pending','installment_complete') and ${posted}>0
      and ${hrAdvance.disbursedOn} is (select min(p.paid_on) from ${hrPayment} p where p.company_id=${ctx.companyId} and p.advance_id=${advanceId} and p.kind='advance_disbursement' and p.status='posted')
      and ((${hrAdvance.status}='installment_pending' and ${posted}<${hrAdvance.amountCents}) or (${hrAdvance.status}='installment_complete' and ${posted}=${hrAdvance.amountCents}))
    ))
  )`;
  return { posted, refunded, consistent };
}

/** Internal SQL predicate for source-payroll evidence checks. */
export function stagedInstallmentCashIsProven(ctx: HrContext, latest: string) {
  return stagedCashHistory(ctx, sql`${hrAdvance.id}`, latest).consistent;
}

/** Finance-only internal current snapshot. One SQL read binds cash, allocation
 * and approval evidence to the same database snapshot; it is not an as-of
 * report and is deliberately not registered on public routes. */
export async function readStagedAdvanceCash(ctx: HrContext, rawId: string) {
  const current = await assertCurrentContext(ctx);
  assertPermission(current, 'finance.read');
  return readStagedCashSnapshot(current, rawId);
}

/** Internal employee projection. The employee can only read their own record;
 * this is not registered on a public route while installment support is gated. */
export async function readOwnStagedAdvanceCash(ctx: HrContext, rawId: string) {
  const current = await assertCurrentContext(ctx);
  assertPermission(current, 'self.read');
  if (!current.personId) throw new HrError('Employee profile not found.', 403);
  const snapshot = await readStagedCashSnapshot(
    current,
    rawId,
    current.personId
  );
  if (snapshot.status === 'review_required') return snapshot;
  return {
    id: snapshot.id,
    currency: snapshot.currency,
    status: snapshot.status,
    approvedCents: snapshot.approvedCents,
    disbursedCents: snapshot.disbursedCents,
    undisbursedCents: snapshot.undisbursedCents,
    refundedCents: snapshot.refundedCents,
    reservedCents: snapshot.reservedCents,
    settledCents: snapshot.settledCents,
    outstandingCents: snapshot.outstandingCents,
  };
}

async function readStagedCashSnapshot(
  ctx: HrContext,
  rawId: string,
  ownPersonId?: string
) {
  const current = ctx;
  const advanceId = idSchema.parse(rawId);
  const { posted, refunded, consistent } = stagedCashHistory(
    current,
    advanceId,
    today()
  );
  const [entry] = await db()
    .select({
      id: hrAdvance.id,
      personId: hrAdvance.personId,
      version: hrAdvance.version,
      currency: hrAdvance.currency,
      status: hrAdvance.status,
      approvedCents: hrAdvance.amountCents,
      postedCents: sql<number>`${posted}`,
      refundedCents: sql<number>`${refunded}`,
      reservedCents: sql<number>`coalesce((select sum(a.amount_cents) from ${hrAllocation} a where a.company_id=${current.companyId} and a.advance_id=${advanceId} and a.status='reserved'),0)`,
      settledCents: sql<number>`coalesce((select sum(a.amount_cents) from ${hrAllocation} a where a.company_id=${current.companyId} and a.advance_id=${advanceId} and a.status='settled'),0)`,
      verified: sql<number>`case when ${consistent} then 1 else 0 end`,
    })
    .from(hrAdvance)
    .where(
      and(
        eq(hrAdvance.id, advanceId),
        eq(hrAdvance.companyId, current.companyId),
        ownPersonId ? eq(hrAdvance.personId, ownPersonId) : undefined
      )
    );
  if (!entry) throw new HrError('Advance not found in this company.', 404);
  await assertCurrentContext(current);
  if (
    ![
      'installment_pending',
      'installment_complete',
      'installment_reversed',
    ].includes(entry.status)
  )
    throw new HrError('This advance is not an installment record.', 409);
  if (Number(entry.verified) !== 1)
    return { id: entry.id, status: 'review_required' as const };
  const values = [
    entry.approvedCents,
    entry.postedCents,
    entry.refundedCents,
    entry.reservedCents,
    entry.settledCents,
  ].map(Number);
  if (!values.every((value) => Number.isSafeInteger(value) && value >= 0))
    return { id: entry.id, status: 'review_required' as const };
  const [
    approvedCents,
    disbursedCents,
    refundedCents,
    reservedCents,
    settledCents,
  ] = values;
  return {
    id: entry.id,
    personId: entry.personId,
    version: entry.version,
    currency: entry.currency,
    status: 'verified' as const,
    approvedCents,
    disbursedCents,
    undisbursedCents: approvedCents - disbursedCents,
    refundedCents,
    reservedCents,
    settledCents,
    availableCents:
      disbursedCents - refundedCents - reservedCents - settledCents,
    outstandingCents: disbursedCents - refundedCents - settledCents,
  };
}

/** Revalidate staged cash in the same batch as a legacy payroll approval. */
export function stagedInstallmentPayrollApprovalGuard(
  ctx: HrContext,
  payrollId: string,
  payrollVersion: number,
  allocations: Array<
    Pick<
      typeof hrAllocation.$inferSelect,
      'id' | 'version' | 'advanceId' | 'personId' | 'amountCents'
    >
  >,
  allowStaged = true
) {
  const cashAsOf = today();
  const { consistent } = stagedCashHistory(ctx, sql`${hrAdvance.id}`, cashAsOf);
  const snapshot = JSON.stringify(
    allocations.map((a) => ({
      id: a.id,
      version: a.version,
      advanceId: a.advanceId,
      personId: a.personId,
      amountCents: a.amountCents,
    }))
  );
  return guard({
    table: hrCompany,
    column: 'currency',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`exists (select 1 from ${hrPayroll} current_payroll where current_payroll.id=${payrollId} and current_payroll.company_id=${ctx.companyId} and current_payroll.version=${payrollVersion} and current_payroll.status='draft' and current_payroll.allocated_cents=(select coalesce(sum(a.amount_cents),0) from ${hrAllocation} a where a.company_id=${ctx.companyId} and a.payroll_id=${payrollId} and a.status='reserved'))
    and (select count(*) from ${hrAllocation} a where a.company_id=${ctx.companyId} and a.payroll_id=${payrollId} and a.status='reserved')=json_array_length(${snapshot})
    and not exists (select 1 from json_each(${snapshot}) e where not exists (select 1 from ${hrAllocation} a where a.company_id=${ctx.companyId} and a.payroll_id=${payrollId} and a.status='reserved' and a.id=json_extract(e.value,'$.id') and a.version=json_extract(e.value,'$.version') and a.advance_id=json_extract(e.value,'$.advanceId') and a.person_id=json_extract(e.value,'$.personId') and a.amount_cents=json_extract(e.value,'$.amountCents')))
    and not exists (
      select 1 from ${hrAllocation} al
      left join ${hrAdvance} on ${hrAdvance.id}=al.advance_id and ${hrAdvance.companyId}=al.company_id
      join ${hrPayroll} current_payroll on current_payroll.id=al.payroll_id and current_payroll.company_id=al.company_id
      where al.company_id=${ctx.companyId} and al.payroll_id=${payrollId} and al.status='reserved'
        and (${hrAdvance.id} is null or ${hrAdvance.personId}<>al.person_id or current_payroll.person_id<>al.person_id or current_payroll.currency<>${hrAdvance.currency} or
          (${hrAdvance.status} = 'disbursed' and not (${fullAdvanceCashIsProven(cashAsOf)})) or
          (${hrAdvance.status} in ('installment_pending','installment_complete','installment_reversed') and not (${allowStaged ? consistent : sql`false`})) or
          ${hrAdvance.status} not in ('disbursed','installment_pending','installment_complete','installment_reversed'))
    )`,
    message:
      'Advance payment records do not match the disbursed amount. Review the cash history.',
  });
}

export function futureCashPayrollApprovalGuard(
  ctx: HrContext,
  payrollId: string
) {
  const cashAsOf = today();
  return guard({
    table: hrCompany,
    column: 'uen',
    where: eq(hrCompany.id, ctx.companyId),
    require: sql`not exists (select 1 from ${hrAllocation} al join ${hrPayment} p on p.company_id=al.company_id and p.advance_id=al.advance_id where al.company_id=${ctx.companyId} and al.payroll_id=${payrollId} and al.status='reserved' and p.status='posted' and p.paid_on>${cashAsOf})`,
    message:
      'Advance disbursement is dated in the future and cannot yet fund payroll.',
  });
}

/** Internal-only legacy payroll reservation against actual posted cash.
 * Public APIs and source payroll approval remain gated. */
export async function stageAdvanceInstallmentAllocation(
  ctx: HrContext,
  raw: unknown
) {
  requireIsolatedInstallmentTest();
  return stageInstallmentAllocation(ctx, raw, 'legacy_manual');
}

/** Internal source-draft reservation only. Public preview and approval remain
 * fail-closed until source refresh, snapshots and client capability are ready. */
export async function stageSourceAdvanceInstallmentAllocation(
  ctx: HrContext,
  raw: unknown
) {
  requireIsolatedInstallmentTest();
  return stageInstallmentAllocation(ctx, raw, 'source');
}

async function stageInstallmentAllocation(
  ctx: HrContext,
  raw: unknown,
  mode: 'legacy_manual' | 'source'
) {
  assertPermission(ctx, 'payroll.write');
  const data = z
    .object({
      payrollId: idSchema,
      advanceId: idSchema,
      amountCents: positiveCents,
      version,
      advanceVersion: version,
      idempotencyKey: requestKey,
    })
    .strict()
    .parse(raw);
  const action = 'payroll.allocate';
  const prior = await previousOperation(ctx, action, data);
  if (prior) {
    await assertCurrentContext(ctx);
    return prior;
  }
  const [payroll, advance] = await Promise.all([
    row<typeof hrPayroll.$inferSelect>(ctx, hrPayroll, data.payrollId),
    row<typeof hrAdvance.$inferSelect>(ctx, hrAdvance, data.advanceId),
  ]);
  if (
    payroll.personId !== advance.personId ||
    payroll.currency !== advance.currency
  )
    throw new Error(
      'Payroll and advance must belong to the same person and currency.'
    );
  const cashAsOf = today();
  const { posted, refunded, consistent } = stagedCashHistory(
    ctx,
    advance.id,
    cashAsOf
  );
  const id = getUuid();
  return write(ctx, action, data, { id }, (q) => [
    claim(
      ctx,
      hrPayroll,
      payroll.id,
      data.version,
      and(
        eq(hrPayroll.status, 'draft'),
        eq(hrPayroll.mode, mode),
        sql`${hrPayroll.adjustmentCaseId} is null and ${hrPayroll.windowId} is null`,
        mode === 'source'
          ? sql`${hrPayroll.currentCalculationId} is not null and exists(select 1 from ${hrPayrollCalculation} calc where calc.id=${hrPayroll.currentCalculationId} and calc.company_id=${ctx.companyId} and calc.payroll_id=${hrPayroll.id})`
          : sql`1`,
        sql`${hrPayroll.otherDeductionsCents}+${hrPayroll.allocatedCents}+${data.amountCents}<=${hrPayroll.grossCents}`,
        sql`${hrPayroll.allocatedCents} = coalesce((select sum(al.amount_cents) from ${hrAllocation} al where al.company_id=${ctx.companyId} and al.payroll_id=${payroll.id} and al.status in ('reserved','settled')),0)`
      )
    ),
    guard({
      table: hrAdvance,
      column: 'currency',
      where: and(
        eq(hrAdvance.id, advance.id),
        eq(hrAdvance.companyId, ctx.companyId)
      ),
      require: sql`not exists (select 1 from ${hrPayment} p where p.company_id=${ctx.companyId} and p.advance_id=${advance.id} and p.status='posted' and p.paid_on>${cashAsOf})`,
      message:
        'Advance disbursement is dated in the future and cannot yet fund payroll.',
    }),
    claim(
      ctx,
      hrAdvance,
      advance.id,
      data.advanceVersion,
      and(
        sql`${hrAdvance.status} in ('installment_pending','installment_complete')`,
        consistent,
        sql`${posted}-${refunded}-${hrAdvance.allocatedCents}>=${data.amountCents}`
      )
    ),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists(select 1 from ${hrPayroll} p join ${hrAdvance} a on a.company_id=p.company_id and a.person_id=p.person_id and a.currency=p.currency where p.id=${payroll.id} and p.company_id=${ctx.companyId} and p.version=${data.version} and a.id=${advance.id} and a.version=${data.advanceVersion})`,
      message: 'Record changed or is locked. Refresh and try again.',
    }),
    q
      .update(hrPayroll)
      .set({
        ...changed(hrPayroll),
        allocatedCents: sql`${hrPayroll.allocatedCents}+${data.amountCents}`,
      })
      .where(
        and(
          eq(hrPayroll.id, payroll.id),
          eq(hrPayroll.companyId, ctx.companyId)
        )
      ),
    q
      .update(hrAdvance)
      .set({
        ...changed(hrAdvance),
        allocatedCents: sql`${hrAdvance.allocatedCents}+${data.amountCents}`,
      })
      .where(
        and(
          eq(hrAdvance.id, advance.id),
          eq(hrAdvance.companyId, ctx.companyId)
        )
      ),
    q.insert(hrAllocation).values({
      id,
      companyId: ctx.companyId,
      personId: payroll.personId,
      payrollId: payroll.id,
      advanceId: advance.id,
      amountCents: data.amountCents,
      ...meta(ctx),
    }),
    q.insert(hrTimeline).values(
      event(
        ctx,
        payroll.personId,
        action,
        '工资预支抵扣已预留',
        'allocation',
        id,
        today(),
        {
          payrollId: payroll.id,
          advanceId: advance.id,
          amountCents: data.amountCents,
        }
      )
    ),
  ]);
}

/**
 * Staged internal building block only: deliberately not registered in any
 * API/agent command. Legacy payroll, reversal and client projections do not
 * yet understand these statuses. Never expose this function until those
 * consumers and old-client capability gates have been upgraded together.
 */
export async function stageAdvanceInstallmentDisbursement(
  ctx: HrContext,
  raw: unknown
) {
  requireIsolatedInstallmentTest();
  assertPermission(ctx, 'advance.write');
  assertPermission(ctx, 'payment.write');
  const data = identity
    .extend({
      ...paymentInput,
      occurredOn: day,
      amountCents: positiveCents,
      reason: note.default(''),
    })
    .strict()
    .parse(raw);
  const action = 'advance.disburse';
  const prior = await previousOperation(ctx, action, data);
  if (prior) {
    await assertCurrentContext(ctx);
    return prior;
  }
  const advance = await row<typeof hrAdvance.$inferSelect>(
    ctx,
    hrAdvance,
    data.id
  );
  if (data.occurredOn < advance.occurredOn)
    throw new Error('Disbursement date cannot be before the advance date.');
  const paymentId = getUuid();
  const { posted, consistent } = stagedCashHistory(
    ctx,
    advance.id,
    data.occurredOn
  );
  return write(ctx, action, data, { id: paymentId }, (q) => [
    claim(
      ctx,
      hrAdvance,
      advance.id,
      data.version,
      and(
        eq(hrAdvance.personId, advance.personId),
        eq(hrAdvance.amountCents, advance.amountCents),
        consistent,
        sql`${posted}+${data.amountCents}<=${hrAdvance.amountCents}`
      )
    ),
    // The guarded row itself can disappear after the pre-read; anchor a second
    // existence/version check to the company row inside the same transaction.
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists (select 1 from ${hrAdvance} a where a.id=${advance.id} and a.company_id=${ctx.companyId} and a.version=${data.version})`,
      message: 'Record changed or is locked. Refresh and try again.',
    }),
    q
      .update(hrAdvance)
      .set({
        ...changed(hrAdvance),
        status: sql`case when ${posted}+${data.amountCents}=${hrAdvance.amountCents} then 'installment_complete' else 'installment_pending' end`,
        disbursedOn: sql`coalesce(${hrAdvance.disbursedOn},${data.occurredOn})`,
      })
      .where(
        and(
          eq(hrAdvance.id, advance.id),
          eq(hrAdvance.companyId, ctx.companyId)
        )
      ),
    q.insert(hrPayment).values({
      id: paymentId,
      companyId: ctx.companyId,
      personId: advance.personId,
      advanceId: advance.id,
      kind: 'advance_disbursement',
      amountCents: data.amountCents,
      paidOn: data.occurredOn,
      method: data.method,
      reference: data.reference,
      reason: data.reason,
      ...meta(ctx),
    }),
    q.insert(hrTimeline).values(
      event(
        ctx,
        advance.personId,
        action,
        '预支已部分付款',
        'payment',
        paymentId,
        data.occurredOn,
        {
          advanceId: advance.id,
          amountCents: data.amountCents,
          method: data.method,
          reference: data.reference,
          reason: data.reason,
        }
      )
    ),
  ]);
}

/** Internal-only refund; never routed until all projections are ready. */
export async function stageAdvanceInstallmentRefund(
  ctx: HrContext,
  raw: unknown
) {
  requireIsolatedInstallmentTest();
  assertPermission(ctx, 'advance.write');
  assertPermission(ctx, 'payment.write');
  const data = identity
    .extend({
      ...paymentInput,
      occurredOn: day,
      amountCents: positiveCents,
      reason: requiredNote,
    })
    .strict()
    .parse(raw);
  const action = 'advance.refund';
  const prior = await previousOperation(ctx, action, data);
  if (prior) {
    await assertCurrentContext(ctx);
    return prior;
  }
  const advance = await row<typeof hrAdvance.$inferSelect>(
    ctx,
    hrAdvance,
    data.id
  );
  const { posted, refunded, consistent } = stagedCashHistory(
    ctx,
    advance.id,
    data.occurredOn
  );
  const paymentId = getUuid();
  return write(ctx, action, data, { id: paymentId }, (q) => [
    claim(
      ctx,
      hrAdvance,
      advance.id,
      data.version,
      and(
        consistent,
        sql`${hrAdvance.status} in ('installment_pending','installment_complete')`,
        sql`${posted}-${refunded}-${hrAdvance.allocatedCents}>=${data.amountCents}`
      )
    ),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists (select 1 from ${hrAdvance} a where a.id=${advance.id} and a.company_id=${ctx.companyId} and a.version=${data.version})`,
      message: 'Record changed or is locked. Refresh and try again.',
    }),
    q
      .update(hrAdvance)
      .set({
        ...changed(hrAdvance),
        refundedCents: sql`${hrAdvance.refundedCents}+${data.amountCents}`,
      })
      .where(
        and(
          eq(hrAdvance.id, advance.id),
          eq(hrAdvance.companyId, ctx.companyId)
        )
      ),
    q.insert(hrPayment).values({
      id: paymentId,
      companyId: ctx.companyId,
      personId: advance.personId,
      advanceId: advance.id,
      kind: 'advance_refund',
      amountCents: data.amountCents,
      paidOn: data.occurredOn,
      method: data.method,
      reference: data.reference,
      reason: data.reason,
      ...meta(ctx),
    }),
    q.insert(hrTimeline).values(
      event(
        ctx,
        advance.personId,
        action,
        '预支现金归还',
        'payment',
        paymentId,
        data.occurredOn,
        {
          advanceId: advance.id,
          amountCents: data.amountCents,
          method: data.method,
          reference: data.reference,
          reason: data.reason,
        }
      )
    ),
  ]);
}

/** Internal-only reversal; no public command until all consumers are ready. */
export async function stageAdvanceInstallmentReversal(
  ctx: HrContext,
  raw: unknown
) {
  requireIsolatedInstallmentTest();
  assertPermission(ctx, 'advance.write');
  assertPermission(ctx, 'payment.write');
  const data = identity
    .extend({
      occurredOn: day,
      reason: requiredNote,
      idempotencyKey: paymentInput.idempotencyKey,
    })
    .strict()
    .parse(raw);
  const action = 'payment.reverse';
  const prior = await previousOperation(ctx, action, data);
  if (prior) {
    await assertCurrentContext(ctx);
    return prior;
  }
  const payment = await row<typeof hrPayment.$inferSelect>(
    ctx,
    hrPayment,
    data.id
  );
  if (
    !['advance_disbursement', 'advance_refund'].includes(payment.kind) ||
    !payment.advanceId ||
    payment.payrollId
  )
    throw new Error('Only an original advance cash movement can be reversed.');
  if (data.occurredOn < payment.paidOn)
    throw new Error(
      'Reversal date cannot be before the original payment date.'
    );
  const advance = await row<typeof hrAdvance.$inferSelect>(
    ctx,
    hrAdvance,
    payment.advanceId
  );
  const { posted, consistent } = stagedCashHistory(
    ctx,
    advance.id,
    data.occurredOn
  );
  const reversalId = getUuid();
  return write(ctx, action, data, { id: reversalId }, (q) => [
    claim(
      ctx,
      hrPayment,
      payment.id,
      data.version,
      and(
        eq(hrPayment.status, 'posted'),
        eq(hrPayment.kind, payment.kind),
        eq(hrPayment.advanceId, advance.id)
      )
    ),
    claim(
      ctx,
      hrAdvance,
      advance.id,
      advance.version,
      and(
        consistent,
        payment.kind === 'advance_disbursement'
          ? and(
              sql`${posted}>=${payment.amountCents}`,
              eq(hrAdvance.refundedCents, 0),
              eq(hrAdvance.allocatedCents, 0)
            )
          : sql`${hrAdvance.refundedCents}>=${payment.amountCents}`,
        sql`${hrAdvance.status} in ('installment_pending','installment_complete')`
      )
    ),
    guard({
      table: hrCompany,
      column: 'name',
      where: eq(hrCompany.id, ctx.companyId),
      require: sql`exists (select 1 from ${hrAdvance} a where a.id=${advance.id} and a.company_id=${ctx.companyId} and a.version=${advance.version}) and exists (select 1 from ${hrPayment} p where p.id=${payment.id} and p.company_id=${ctx.companyId} and p.version=${data.version} and p.advance_id=${advance.id}) and not exists (select 1 from ${hrPayrollPaymentItem} b where b.company_id=${ctx.companyId} and b.payment_id=${payment.id})`,
      message: 'Record changed or is locked. Refresh and try again.',
    }),
    q
      .update(hrAdvance)
      .set({
        ...changed(hrAdvance),
        ...(payment.kind === 'advance_disbursement'
          ? {
              status: sql`case when ${posted}-${payment.amountCents}=0 then 'installment_reversed' else 'installment_pending' end`,
              disbursedOn: sql`(select min(p.paid_on) from ${hrPayment} p where p.company_id=${ctx.companyId} and p.advance_id=${advance.id} and p.kind='advance_disbursement' and p.status='posted' and p.id<>${payment.id})`,
            }
          : {
              refundedCents: sql`${hrAdvance.refundedCents}-${payment.amountCents}`,
            }),
      })
      .where(
        and(
          eq(hrAdvance.id, advance.id),
          eq(hrAdvance.companyId, ctx.companyId)
        )
      ),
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
      id: reversalId,
      companyId: ctx.companyId,
      personId: payment.personId,
      advanceId: advance.id,
      kind:
        payment.kind === 'advance_disbursement'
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
        reversalId,
        data.occurredOn,
        {
          reversesPaymentId: payment.id,
          advanceId: advance.id,
          amountCents: payment.amountCents,
          reason: data.reason,
        }
      )
    ),
  ]);
}
