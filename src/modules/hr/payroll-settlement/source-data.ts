import { and, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany, hrEmployment, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrLeaveManagedRequest,
  hrLeaveSegment,
} from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrAdvance,
  hrAllocation,
  hrPayment,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import { hrPayrollPolicy } from '@/config/db/hr-payroll-settlement-schema';
import { hrWorkQuantityStatement } from '@/config/db/hr-work-quantity-schema';
import type {
  PayrollSettlementIntent,
  PayrollSettlementPolicyDefinition,
} from '@/config/hr/payroll-settlement';
import type { PayrollWindowInput } from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { fullAdvanceCashIsProven } from '../operations/advance-cash-guard';
import {
  stagedInstallmentCashIsProven,
  stagedInstallmentPayrollApprovalGuard,
} from '../operations/advance-installment-staged';
import { today } from '../operations/shared';
import { readBatch } from '../read-batch';
import { parsePayrollPolicy } from './policy-validation';
import {
  addDay,
  CHANGED,
  dates,
  HrError,
  limits,
  payrollGuard,
  period,
  setCondition,
  type PayrollRow,
} from './shared';

export type PolicyRow = typeof hrPayrollPolicy.$inferSelect;
export function selectPayrollPolicy(rows: PolicyRow[], date: string) {
  const row = rows
    .filter((r) => r.status === 'published' && r.effectiveFrom <= date)
    .sort(
      (a, b) =>
        b.effectiveFrom.localeCompare(a.effectiveFrom) ||
        b.revision - a.revision
    )[0];
  if (!row || (row.effectiveUntil && row.effectiveUntil < date)) return null;
  return {
    row,
    definition: parsePayrollPolicy(JSON.parse(row.definitionJson)),
  };
}
export async function loadPayrollSourceData(
  ctx: HrContext,
  intent: PayrollSettlementIntent,
  payroll?: PayrollRow,
  options: {
    excludeAllocations?: boolean;
    window?: PayrollWindowInput;
    internalStagedCash?: boolean;
  } = {}
) {
  const personWhere = and(
    eq(hrPerson.companyId, ctx.companyId),
    eq(hrPerson.id, intent.personId)
  )!;
  const bounds = options.window
    ? {
        key: options.window.postingMonth,
        startOn: options.window.startOn,
        endOn: options.window.endOn,
        timezone: 'UTC',
      }
    : period(intent.period, 'UTC');
  const timeWhere = sql`${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${intent.personId} and ${hrTimesheet.date}>=${bounds.startOn} and ${hrTimesheet.date}<=${bounds.endOn} and ${hrTimesheet.status}='approved'`;
  // Read prior-day overnight records only for overlap checks, never as pay sources.
  const priorTimeWhere = sql`${intent.absenceDays.some((d) => d.date === bounds.startOn) ? 1 : 0}=1 and ${hrTimesheet.companyId}=${ctx.companyId} and ${hrTimesheet.personId}=${intent.personId} and ${hrTimesheet.date}=${addDay(bounds.startOn, -1)} and ${hrTimesheet.status}='approved' and (${hrTimesheet.startTime} is null or ${hrTimesheet.endTime} is null or ${hrTimesheet.endTime}<=${hrTimesheet.startTime})`;
  const employmentWhere = sql`${hrEmployment.companyId}=${ctx.companyId} and ${hrEmployment.personId}=${intent.personId} and ${hrEmployment.status} in ('active','ended') and ${hrEmployment.startOn}<=${bounds.endOn} and (${hrEmployment.endOn} is null or ${hrEmployment.endOn}>=${addDay(bounds.startOn, -1)})`;
  // A month-end fixed allowance keeps its original dated rate/policy, even when
  // the closing window starts later in that month. Do not choose today's rule.
  const policyStart = options.window
    ? `${bounds.startOn.slice(0, 7)}-01`
    : bounds.startOn;
  const policyEnd = options.window
    ? period(bounds.endOn.slice(0, 7), 'UTC').endOn
    : bounds.endOn;
  const policyDates = dates(
    policyStart === '2000-01-01' ? policyStart : addDay(policyStart, -1),
    policyEnd === '2199-12-31' ? policyEnd : addDay(policyEnd)
  );
  const policyWhere = sql`${hrPayrollPolicy.companyId}=${ctx.companyId} and ${hrPayrollPolicy.personId}=${intent.personId} and ${hrPayrollPolicy.status}='published' and exists(select 1 from json_each(${JSON.stringify(policyDates)}) d where ${hrPayrollPolicy.effectiveFrom}<=d.value and not exists(select 1 from ${hrPayrollPolicy} newer where newer.company_id=${ctx.companyId} and newer.person_id=${intent.personId} and newer.status='published' and newer.effective_from<=d.value and (newer.effective_from>${hrPayrollPolicy.effectiveFrom} or (newer.effective_from=${hrPayrollPolicy.effectiveFrom} and newer.revision>${hrPayrollPolicy.revision}))))`;
  const leaveWhere = sql`${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.personId}=${intent.personId} and ${hrLeaveRequest.status}='approved' and ${hrLeaveRequest.leaveType}='unpaid' and ((${hrLeaveRequest.startOn}<=${bounds.endOn} and ${hrLeaveRequest.endOn}>=${bounds.startOn}) or exists(select 1 from ${hrLeaveSegment} where ${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id} and ${hrLeaveSegment.date} between ${bounds.startOn} and ${bounds.endOn}))`;
  const statementWhere = sql`${hrWorkQuantityStatement.companyId}=${ctx.companyId} and ${hrWorkQuantityStatement.personId}=${intent.personId} and ${hrWorkQuantityStatement.id} in (select value from json_each(${JSON.stringify(intent.quantityStatementIds)}))`;
  const allocationWhere = sql`${hrAllocation.companyId}=${ctx.companyId} and ${hrAllocation.payrollId}=${options.excludeAllocations ? '' : (payroll?.id ?? '')} and ${hrAllocation.status} in ('reserved','settled')`;
  const segmentWhere = sql`${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId} in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveWhere})`;
  const managedWhere = sql`${hrLeaveManagedRequest.companyId}=${ctx.companyId} and ${hrLeaveManagedRequest.requestId} in (select ${hrLeaveRequest.id} from ${hrLeaveRequest} where ${leaveWhere})`;
  const [
    people,
    companies,
    times,
    priorTimes,
    employment,
    policies,
    leaves,
    segments,
    managed,
    statements,
    allocations,
  ] = await readBatch<
    [
      Array<typeof hrPerson.$inferSelect>,
      Array<typeof hrCompany.$inferSelect>,
      Array<typeof hrTimesheet.$inferSelect>,
      Array<typeof hrTimesheet.$inferSelect>,
      Array<typeof hrEmployment.$inferSelect>,
      PolicyRow[],
      Array<typeof hrLeaveRequest.$inferSelect>,
      Array<typeof hrLeaveSegment.$inferSelect>,
      Array<typeof hrLeaveManagedRequest.$inferSelect>,
      Array<typeof hrWorkQuantityStatement.$inferSelect>,
      Array<typeof hrAllocation.$inferSelect>,
    ]
  >([
    db().select().from(hrPerson).where(personWhere),
    db().select().from(hrCompany).where(eq(hrCompany.id, ctx.companyId)),
    db()
      .select()
      .from(hrTimesheet)
      .where(timeWhere)
      .orderBy(hrTimesheet.id)
      .limit(limits.maxSources + 1),
    db()
      .select()
      .from(hrTimesheet)
      .where(priorTimeWhere)
      .orderBy(hrTimesheet.id)
      .limit(limits.maxSources + 1),
    db()
      .select()
      .from(hrEmployment)
      .where(employmentWhere)
      .orderBy(hrEmployment.id)
      .limit(201),
    db()
      .select()
      .from(hrPayrollPolicy)
      .where(policyWhere)
      .orderBy(hrPayrollPolicy.id)
      .limit(501),
    db()
      .select()
      .from(hrLeaveRequest)
      .where(leaveWhere)
      .orderBy(hrLeaveRequest.id)
      .limit(1001),
    db()
      .select()
      .from(hrLeaveSegment)
      .where(segmentWhere)
      .orderBy(hrLeaveSegment.id)
      .limit(2001),
    db()
      .select()
      .from(hrLeaveManagedRequest)
      .where(managedWhere)
      .orderBy(hrLeaveManagedRequest.requestId)
      .limit(1001),
    db()
      .select()
      .from(hrWorkQuantityStatement)
      .where(statementWhere)
      .orderBy(hrWorkQuantityStatement.id),
    db()
      .select()
      .from(hrAllocation)
      .where(allocationWhere)
      .orderBy(hrAllocation.id)
      .limit(1001),
  ]);
  const person = people[0],
    company = companies[0];
  // A draft preview must not present an advance deduction as funded when its
  // underlying cash is missing, inconsistent, or has not occurred yet.
  // Approval repeats these checks inside its atomic transaction.
  let installmentFunding: Array<{
    advance: typeof hrAdvance.$inferSelect;
    payments: Array<typeof hrPayment.$inferSelect>;
  }> = [];
  let installmentPaymentWhere: ReturnType<typeof and> | undefined;
  if (payroll?.status === 'draft' && allocations.length) {
    const ids = [...new Set(allocations.map((a) => a.advanceId))];
    // D1 limits bound parameters; reject oversized experimental snapshots
    // before constructing an IN clause rather than silently truncating them.
    if (options.internalStagedCash && ids.length > 80)
      throw new HrError(
        'Advance cash sources exceed the supported capacity.',
        422
      );
    const cashAsOf = today();
    const advances: Array<
      Pick<
        typeof hrAdvance.$inferSelect,
        'id' | 'personId' | 'currency' | 'status' | 'disbursedOn'
      > & { proven: number; stagedProven: number }
    > = await db()
      .select({
        id: hrAdvance.id,
        personId: hrAdvance.personId,
        currency: hrAdvance.currency,
        status: hrAdvance.status,
        disbursedOn: hrAdvance.disbursedOn,
        proven: sql<number>`case when ${fullAdvanceCashIsProven(cashAsOf)} then 1 else 0 end`,
        stagedProven: options.internalStagedCash
          ? sql<number>`case when ${stagedInstallmentCashIsProven(ctx, cashAsOf)} then 1 else 0 end`
          : sql<number>`0`,
      })
      .from(hrAdvance)
      .where(
        and(eq(hrAdvance.companyId, ctx.companyId), inArray(hrAdvance.id, ids))
      );
    if (advances.some((a) => a.disbursedOn && a.disbursedOn > cashAsOf))
      throw new HrError(
        'Advance disbursement is dated in the future and cannot yet fund payroll.',
        409
      );
    if (
      advances.length !== ids.length ||
      allocations.some((allocation) => {
        const advance = advances.find((a) => a.id === allocation.advanceId);
        return (
          allocation.status !== 'reserved' ||
          allocation.personId !== payroll.personId ||
          !advance ||
          advance.personId !== payroll.personId ||
          advance.currency !== payroll.currency ||
          !(
            (advance.status === 'disbursed' && advance.proven) ||
            (options.internalStagedCash &&
              ['installment_pending', 'installment_complete'].includes(
                advance.status
              ) &&
              advance.stagedProven)
          )
        );
      })
    )
      throw new HrError(
        'Advance payment records do not match the disbursed amount. Review the cash history.',
        409
      );
    const stagedIds = advances
      .filter((a) =>
        ['installment_pending', 'installment_complete'].includes(a.status)
      )
      .map((a) => a.id);
    if (stagedIds.length) {
      installmentPaymentWhere = and(
        eq(hrPayment.companyId, ctx.companyId),
        inArray(hrPayment.advanceId, stagedIds)
      );
      const [stagedAdvances, payments]: [
        Array<typeof hrAdvance.$inferSelect>,
        Array<typeof hrPayment.$inferSelect>,
      ] = await Promise.all([
        db()
          .select()
          .from(hrAdvance)
          .where(
            and(
              eq(hrAdvance.companyId, ctx.companyId),
              inArray(hrAdvance.id, stagedIds)
            )
          )
          .orderBy(hrAdvance.id),
        db()
          .select()
          .from(hrPayment)
          .where(installmentPaymentWhere)
          .orderBy(hrPayment.id)
          .limit(2001),
      ]);
      if (
        payments.length > 2000 ||
        stagedAdvances.length !== stagedIds.length ||
        stagedAdvances.some(
          (a) =>
            !['installment_pending', 'installment_complete'].includes(a.status)
        )
      )
        throw new HrError(
          'Advance cash sources exceed the supported capacity or changed.',
          409
        );
      installmentFunding = stagedAdvances.map((advance) => ({
        advance,
        payments: payments.filter((p) => p.advanceId === advance.id),
      }));
    }
  }
  if (!person || !company)
    throw new HrError('Payroll employee not found.', 404);
  if (
    times.length > limits.maxSources ||
    priorTimes.length > limits.maxSources ||
    employment.length > 200 ||
    policies.length > 500 ||
    leaves.length > 1000 ||
    segments.length > 2000 ||
    allocations.length > 1000
  )
    throw new HrError('Payroll sources exceed the supported capacity.', 422);
  if (
    statements.length !== intent.quantityStatementIds.length ||
    statements.some((s) => s.status !== 'confirmed')
  )
    throw new HrError(
      'Select confirmed payroll quantity statements for this employee.',
      409
    );
  const periodDetails = { ...bounds, timezone: company.timezone };
  const days = dates(bounds.startOn, bounds.endOn);
  const selected = days.map((date) => ({
    date,
    policy: selectPayrollPolicy(policies, date),
  }));
  const fundingGuards =
    installmentFunding.length && payroll
      ? [
          stagedInstallmentPayrollApprovalGuard(
            ctx,
            payroll.id,
            payroll.version,
            allocations,
            true
          ),
          payrollGuard(
            ctx,
            setCondition(
              hrAdvance,
              and(
                eq(hrAdvance.companyId, ctx.companyId),
                inArray(
                  hrAdvance.id,
                  installmentFunding.map((f) => f.advance.id)
                )
              )!,
              installmentFunding.map((f) => f.advance),
              [
                'id',
                'version',
                'status',
                'personId',
                'currency',
                'amountCents',
                'occurredOn',
                'reason',
                'allocatedCents',
                'refundedCents',
                'disbursedOn',
              ]
            )
          ),
          payrollGuard(
            ctx,
            setCondition(
              hrPayment,
              installmentPaymentWhere!,
              installmentFunding.flatMap((f) => f.payments),
              [
                'id',
                'version',
                'advanceId',
                'personId',
                'currency',
                'kind',
                'amountCents',
                'paidOn',
                'status',
                'reversesPaymentId',
              ]
            )
          ),
        ]
      : [];
  // The source rows above are gathered in several queries. Recheck the cash
  // predicate and both captured sets in one SQL snapshot before returning a
  // preview, as well as in the eventual refresh transaction.
  if (fundingGuards.length) {
    const [snapshot] = await db()
      .select({
        cash: sql<number>`case when ${fundingGuards[0].require} then 1 else 0 end`,
        advance: sql<number>`case when ${fundingGuards[1].require} then 1 else 0 end`,
        payments: sql<number>`case when ${fundingGuards[2].require} then 1 else 0 end`,
      })
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId));
    if (
      !snapshot ||
      [snapshot.cash, snapshot.advance, snapshot.payments].some(
        (v) => Number(v) !== 1
      )
    )
      throw new HrError(
        'Advance cash sources changed. Refresh and try again.',
        409
      );
  }
  const guards = () => [
    ...fundingGuards,
    payrollGuard(ctx, setCondition(hrPerson, personWhere, people)),
    payrollGuard(
      ctx,
      sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${ctx.companyId} and ${hrCompany.timezone}=${company.timezone})`
    ),
    ...[
      setCondition(hrTimesheet, timeWhere, times),
      setCondition(hrTimesheet, priorTimeWhere, priorTimes),
      setCondition(hrEmployment, employmentWhere, employment),
      setCondition(hrPayrollPolicy, policyWhere, policies),
      setCondition(hrLeaveRequest, leaveWhere, leaves),
      setCondition(hrLeaveSegment, segmentWhere, segments, [
        'id',
        'requestId',
        'date',
        'startMinute',
        'endMinute',
        'chargeMinutes',
        'businessDate',
      ]),
      setCondition(hrLeaveManagedRequest, managedWhere, managed, [
        'requestId',
        'snapshotJson',
        'durationMinutes',
        'calculationMode',
      ]),
      setCondition(hrWorkQuantityStatement, statementWhere, statements),
      setCondition(hrAllocation, allocationWhere, allocations),
    ].map((c) => payrollGuard(ctx, c, CHANGED)),
  ];
  return {
    intent,
    window: options.window ?? null,
    person,
    company,
    period: periodDetails,
    days,
    times,
    priorTimes,
    employment,
    policies,
    selected,
    leaves,
    segments,
    managed,
    statements,
    allocations,
    installmentFunding,
    guards,
  };
}
