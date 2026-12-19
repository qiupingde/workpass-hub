import { sql } from 'drizzle-orm';

import {
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';

/**
 * Current full-disbursement flows must not lend against an approval or a
 * status flag without matching posted cash. This is intentionally evaluated
 * inside the atomic write batch; it does not enable partial disbursement.
 */
export function fullAdvanceCashIsProven(latestDate?: string) {
  // Drizzle may remove qualification from interpolated columns in SELECT
  // projections. Explicit qualification is required for correlated reads;
  // otherwise p.company_id = company_id can accidentally bind both sides to p.
  const col = (name: string) => sql.raw(`"hr_advance"."${name}"`);
  const disbursedOn = col('disbursed_on');
  const occurredOn = col('occurred_on');
  const companyId = col('company_id');
  const personId = col('person_id');
  const currency = col('currency');
  const advanceId = col('id');
  const amountCents = col('amount_cents');
  const refundedCents = col('refunded_cents');
  const allocatedCents = col('allocated_cents');
  return sql`(
    (
    ${disbursedOn} is not null
    and length(${disbursedOn})=10
    and date(${disbursedOn}, '+0 days') is ${disbursedOn}
    and length(${occurredOn})=10
    and date(${occurredOn}, '+0 days') is ${occurredOn}
    and ${disbursedOn} >= ${occurredOn}
    and
    not exists (
      select 1 from ${hrPayment} p
      where p.company_id=${companyId} and p.advance_id=${advanceId}
        and p.kind='advance_disbursement' and p.status='posted'
        and (p.person_id<>${personId} or p.currency<>${currency} or p.amount_cents<=0
          or p.paid_on is not ${disbursedOn}
          ${latestDate ? sql`or p.paid_on>${latestDate}` : sql``})
    ) and
    coalesce((select sum(p.amount_cents) from ${hrPayment} p
      where p.company_id=${companyId} and p.advance_id=${advanceId}
        and p.kind='advance_disbursement' and p.status='posted'),0)=${amountCents}
    )
    and not exists(select 1 from ${hrPayment} p where p.advance_id=${advanceId}
      and p.kind in ('advance_disbursement','advance_disbursement_reversal') and (
        p.company_id<>${companyId} or p.person_id<>${personId} or p.currency<>${currency}
        or p.amount_cents<=0 or length(p.paid_on)<>10 or date(p.paid_on,'+0 days') is not p.paid_on
        or p.paid_on<${occurredOn} ${latestDate ? sql`or p.paid_on>${latestDate}` : sql``}
        or not (
          (p.kind='advance_disbursement' and p.status='posted' and p.reverses_payment_id is null)
          or (p.kind='advance_disbursement' and p.status='reversed' and p.reverses_payment_id is null and exists (
            select 1 from ${hrPayment} r where r.reverses_payment_id=p.id and r.kind='advance_disbursement_reversal'
              and r.status='posted' and r.company_id=p.company_id and r.advance_id=p.advance_id
              and r.person_id=p.person_id and r.currency=p.currency and r.amount_cents=p.amount_cents and r.paid_on>=p.paid_on))
          or (p.kind='advance_disbursement_reversal' and p.status='posted' and exists (
            select 1 from ${hrPayment} o where o.id=p.reverses_payment_id and o.kind='advance_disbursement'
              and o.status='reversed' and o.company_id=p.company_id and o.advance_id=p.advance_id
              and o.person_id=p.person_id and o.currency=p.currency and o.amount_cents=p.amount_cents and p.paid_on>=o.paid_on))
        )
      ))
    and (${refundedCents}=coalesce((select sum(p.amount_cents) from ${hrPayment} p
      where p.company_id=${companyId} and p.advance_id=${advanceId}
        and p.kind='advance_refund' and p.status='posted'),0)
    and ${allocatedCents}=coalesce((select sum(a.amount_cents) from ${hrAllocation} a
      where a.company_id=${companyId} and a.advance_id=${advanceId}
        and a.status in ('reserved','settled')),0)
    and ${refundedCents}>=0 and ${allocatedCents}>=0
    and ${refundedCents}+${allocatedCents}<=${amountCents})
    and not exists(select 1 from ${hrPayment} p where p.advance_id=${advanceId}
      and p.kind in ('advance_refund','advance_refund_reversal') and (
        p.company_id<>${companyId} or p.person_id<>${personId} or p.currency<>${currency}
        or p.amount_cents<=0 or length(p.paid_on)<>10 or date(p.paid_on,'+0 days') is not p.paid_on
        or p.paid_on<${occurredOn}
        or (p.kind='advance_refund' and p.status='posted' and p.paid_on<${disbursedOn})
        ${latestDate ? sql`or p.paid_on>${latestDate}` : sql``}
        or not (
          (p.kind='advance_refund' and p.status='posted' and p.reverses_payment_id is null)
          or (p.kind='advance_refund' and p.status='reversed' and p.reverses_payment_id is null and exists (
            select 1 from ${hrPayment} r where r.reverses_payment_id=p.id and r.kind='advance_refund_reversal'
              and r.status='posted' and r.company_id=p.company_id and r.advance_id=p.advance_id
              and r.person_id=p.person_id and r.currency=p.currency and r.amount_cents=p.amount_cents and r.paid_on>=p.paid_on))
          or (p.kind='advance_refund_reversal' and p.status='posted' and exists (
            select 1 from ${hrPayment} o where o.id=p.reverses_payment_id and o.kind='advance_refund'
              and o.status='reversed' and o.company_id=p.company_id and o.advance_id=p.advance_id
              and o.person_id=p.person_id and o.currency=p.currency and o.amount_cents=p.amount_cents and p.paid_on>=o.paid_on))
        )
      ))
    and not exists(select 1 from ${hrAllocation} a left join ${hrPayroll} pr
      on pr.id=a.payroll_id and pr.company_id=a.company_id where a.advance_id=${advanceId}
      and (a.company_id<>${companyId} or a.person_id<>${personId} or a.amount_cents<=0
        or a.status not in ('reserved','settled','reversed') or pr.id is null
        or pr.person_id<>${personId} or pr.currency<>${currency}
        or (a.status='reserved' and pr.status<>'draft')
        or (a.status='settled' and pr.status<>'approved')))
  )`;
}
