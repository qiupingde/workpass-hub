import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrAttendanceCalculation } from '@/config/db/hr-attendance-schema';
import { hrPayrollPaymentItem } from '@/config/db/hr-bank-export-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrAllocation,
  hrPayment,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
} from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollComponentAllocation } from '@/config/db/hr-payroll-window-schema';
import { hrWorkQuantityStatement } from '@/config/db/hr-work-quantity-schema';
import type {
  PayrollSettlementAllocation,
  PayrollSettlementCalculatedLine,
  PayrollSettlementLegacyLine,
  PayrollSettlementPayment,
  PayrollSettlementSourceRow,
} from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowRounding,
  PayrollWindowsLine,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { calculationHistoryCondition } from '../attendance/calculation-history';
import { leaveReadCondition } from '../leave-management/scope';
import {
  requireEmployeeFinancialV4,
  requireV3Payroll,
} from '../payroll-adjustments/compatibility';
import { requireV1Payroll } from '../payroll-windows/compatibility';
import {
  invalidWindowRounding,
  requireWindowAllocationCoverage,
  validateAllocationRows,
  validateFrozenWindowRounding,
} from '../payroll-windows/frozen-rounding';
import { employeeRounding } from '../payroll-windows/ledger';
import { readBatch } from '../read-batch';
import { timesheetReadCondition } from '../time-access';
import { statementReadCondition } from '../work-quantities/access';
import { requirePayrollRead } from './access';
import { payrollSnapshot } from './read-model';
import { bindPayrollSection } from './section-binding';
import { current, HrError, id, paging } from './shared';
import { pageOf } from './sources';

export async function safePayrollSources(
  ctx: HrContext,
  rows: PayrollSettlementSourceRow[]
) {
  const ids = JSON.stringify(
    rows.flatMap((r) => (r.reference.id ? [r.reference.id] : []))
  );
  const selected = (column: ReturnType<typeof sql>) =>
    sql`${column} in(select value from json_each(${ids}))`;
  const [times, leaves, quantities, calculations] = await readBatch<
    [
      Array<{ id: string }>,
      Array<{ id: string; personId: string }>,
      Array<{ id: string }>,
      Array<{ id: string }>,
    ]
  >([
    db()
      .select({ id: hrTimesheet.id })
      .from(hrTimesheet)
      .where(
        and(timesheetReadCondition(ctx), selected(sql`${hrTimesheet.id}`))
      ),
    db()
      .select({ id: hrLeaveRequest.id, personId: hrLeaveRequest.personId })
      .from(hrLeaveRequest)
      .where(and(leaveReadCondition(ctx), selected(sql`${hrLeaveRequest.id}`))),
    db()
      .select({ id: hrWorkQuantityStatement.id })
      .from(hrWorkQuantityStatement)
      .where(
        and(
          statementReadCondition(ctx),
          selected(sql`${hrWorkQuantityStatement.id}`)
        )
      ),
    db()
      .select({ id: hrAttendanceCalculation.id })
      .from(hrAttendanceCalculation)
      .where(
        and(
          eq(hrAttendanceCalculation.companyId, ctx.companyId),
          selected(sql`${hrAttendanceCalculation.id}`),
          calculationHistoryCondition(
            ctx,
            sql`${hrAttendanceCalculation.personId}`,
            sql`${hrAttendanceCalculation.resultJson}`,
            sql`${hrAttendanceCalculation.sourceJson}`
          )
        )
      ),
  ]);
  return rows.map((r) => {
    const ref = {
      ...r.reference,
      canOpenRecord: false,
      leaveDetailScope: null as 'mine' | 'review' | null,
    };
    if (ref.kind === 'timesheet')
      ref.canOpenRecord = times.some((t) => t.id === ref.id);
    else if (ref.kind === 'attendance_calculation')
      ref.canOpenRecord = calculations.some((t) => t.id === ref.id);
    else if (ref.kind === 'quantity_statement')
      ref.canOpenRecord = quantities.some((t) => t.id === ref.id);
    else if (ref.kind === 'payroll_policy')
      ref.canOpenRecord = ctx.permissions.includes('finance.read');
    else if (ref.kind === 'leave') {
      const leave = leaves.find((t) => t.id === ref.id);
      ref.canOpenRecord = !!leave;
      ref.leaveDetailScope = leave
        ? leave.personId === ctx.personId
          ? 'mine'
          : 'review'
        : null;
    }
    return { ...r, reference: ref };
  });
}
export async function readPayrollSection(
  ctx: HrContext,
  raw: Record<string, unknown>,
  windowV2 = false
) {
  const { payroll, management } = await requirePayrollRead(
      ctx,
      raw.id,
      raw.scope
    ),
    { page, pageSize } = paging.parse(raw),
    view = String(raw.view);
  requireEmployeeFinancialV4(raw.scope, raw.settlementRepresentation);
  const { sectionReadStamp, assertSectionStillReadable } =
    await bindPayrollSection(ctx, raw, payroll, management);
  if (!management && view === 'allocations')
    throw new HrError('Use the published historical allocation view.', 403);
  if (view === 'historicalAllocations') {
    if (management || payroll.mode !== 'source' || !payroll.reviewedAt)
      throw new HrError('Historical payroll allocations are unavailable.', 409);
    const frozen = payrollSnapshot(payroll);
    const historical = z
      .array(
        z.object({
          id: z.string(),
          advanceId: z.string(),
          amountCents: z.number().int().nonnegative(),
        })
      )
      .parse(frozen?.allocations);
    await assertSectionStillReadable();
    return {
      ...pageOf(
        historical.map((a) => ({ ...a, adoptedAt: payroll.reviewedAt! })),
        page,
        pageSize
      ),
      basis: 'payroll_approval_snapshot',
      settlementRepresentation: 'published_financial_v4',
      ...(sectionReadStamp ? { sectionReadStamp } : {}),
    };
  }
  if (!management && view === 'payments')
    throw new HrError(
      'Live payment history is unavailable in employee view.',
      403
    );
  if (!windowV2) requireV1Payroll(payroll);
  if (management)
    await requireV3Payroll(ctx, payroll, raw.settlementRepresentation);
  if (windowV2) await requireWindowAllocationCoverage(ctx, payroll);
  if (
    raw.calculationId &&
    !management &&
    raw.calculationId !== payroll.currentCalculationId
  )
    throw new HrError('Payroll calculation not found.', 404);
  if (view === 'payments' || view === 'allocations') {
    const table = view === 'payments' ? hrPayment : hrAllocation,
      where = and(
        eq(table.companyId, ctx.companyId),
        eq(table.payrollId, payroll.id)
      )!;
    const [counts] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(table)
      .where(where);
    const snapshot = payrollSnapshot(payroll),
      adopted = Array.isArray(snapshot?.allocations)
        ? (snapshot.allocations as Array<{ id: string; amountCents: number }>)
        : [];
    let items: PayrollSettlementPayment[] | PayrollSettlementAllocation[];
    if (view === 'payments') {
      const rows: Array<typeof hrPayment.$inferSelect> = await db()
        .select()
        .from(hrPayment)
        .where(where)
        .orderBy(desc(hrPayment.createdAt), desc(hrPayment.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      const bankLinked: Array<{ id: string }> = await db()
        .select({ id: hrPayrollPaymentItem.paymentId })
        .from(hrPayrollPaymentItem)
        .where(
          sql`${hrPayrollPaymentItem.companyId}=${ctx.companyId} and ${hrPayrollPaymentItem.paymentId} in(select value from json_each(${JSON.stringify(rows.map((r) => r.id))}))`
        );
      items = rows.map(
        (r): PayrollSettlementPayment => ({
          id: r.id,
          version: r.version,
          kind: r.kind as 'payroll_payment' | 'payroll_reversal',
          status: r.status as 'posted' | 'reversed',
          currency: 'SGD',
          amountCents: r.amountCents,
          paidOn: r.paidOn,
          method: r.method,
          reversesPaymentId: r.reversesPaymentId,
          createdAt: r.createdAt,
          managementReference: management ? r.reference : null,
          managementReason: management ? r.reason : null,
          canReverse:
            management &&
            ctx.permissions.includes('payment.write') &&
            r.kind === 'payroll_payment' &&
            r.status === 'posted' &&
            !bankLinked.some((b) => b.id === r.id),
        })
      );
    } else {
      const rows: Array<typeof hrAllocation.$inferSelect> = await db()
        .select()
        .from(hrAllocation)
        .where(where)
        .orderBy(desc(hrAllocation.createdAt), desc(hrAllocation.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      items = rows.map((r) => ({
        id: r.id,
        version: r.version,
        advanceId: r.advanceId,
        amountCents: r.amountCents,
        adoptedAmountCents:
          adopted.find((a) => a.id === r.id)?.amountCents ?? null,
        adoptedAt: adopted.some((a) => a.id === r.id)
          ? payroll.reviewedAt
          : null,
        currentStatus: r.status as 'reserved' | 'settled' | 'reversed',
        observedAt: Date.now(),
        canOpenRecord: false,
        installment: null,
        canUnallocate:
          management &&
          ctx.permissions.includes('payroll.write') &&
          payroll.status === 'draft' &&
          r.status === 'reserved',
      }));
    }
    await assertSectionStillReadable();
    return {
      items,
      total: Number(counts?.n ?? 0),
      page,
      pageSize,
      ...(sectionReadStamp ? { sectionReadStamp } : {}),
    };
  }
  if (view === 'calculations') {
    if (!management) throw new HrError('Permission denied', 403);
    const where = and(
      eq(hrPayrollCalculation.companyId, ctx.companyId),
      eq(hrPayrollCalculation.payrollId, payroll.id)
    )!;
    const [rows, counts] = await readBatch<
      [Array<typeof hrPayrollCalculation.$inferSelect>, Array<{ n: number }>]
    >([
      db()
        .select()
        .from(hrPayrollCalculation)
        .where(where)
        .orderBy(desc(hrPayrollCalculation.revision))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(hrPayrollCalculation)
        .where(where),
    ]);
    await assertSectionStillReadable();
    return {
      items: rows.map((c) => ({
        id: c.id,
        revision: c.revision,
        createdAt: c.createdAt,
        totals: JSON.parse(c.resultJson).totals,
        isCurrent: c.id === payroll.currentCalculationId,
        sourceCurrent: null,
        canOpenRecord: true,
      })),
      total: Number(counts[0]?.n ?? 0),
      page,
      pageSize,
      ...(sectionReadStamp ? { sectionReadStamp } : {}),
    };
  }
  if (payroll.mode === 'legacy_manual') {
    if (view !== 'lines')
      return {
        ...pageOf([], page, pageSize),
        ...(sectionReadStamp ? { sectionReadStamp } : {}),
      };
    const snapshot = payrollSnapshot(payroll);
    let rawLines: unknown;
    try {
      rawLines =
        payroll.status === 'draft'
          ? JSON.parse(payroll.linesJson)
          : snapshot?.lines;
    } catch {
      throw new HrError(
        'Historical payroll lines are unavailable. Please review the original records.',
        409
      );
    }
    const parsed = z
      .array(
        z.object({
          type: z.enum(['earning', 'deduction']),
          label: z.string().trim().min(1).max(200),
          amountCents: z.number().int().min(0).max(100_000_000),
        })
      )
      .min(1)
      .max(100)
      .safeParse(rawLines);
    if (!parsed.success)
      throw new HrError(
        'Historical payroll lines are unavailable. Please review the original records.',
        409
      );
    const lines = parsed.data;
    const items: PayrollSettlementLegacyLine[] = lines.map((r, i) => ({
      kind: 'legacy_manual',
      id: `legacy:${payroll.id}:${i}`,
      key: `legacy:${i}`,
      label: r.label,
      type: r.type,
      category: 'legacy_manual',
      amountCents: r.amountCents,
      unit: null,
      quantity: null,
      rate: null,
      rounding: null,
      exactMinorUnits: null,
      actualDates: [],
      sourceCount: 0,
      policyReferences: [],
      employeeExplanation: r.label,
      managementReason: null,
    }));
    await assertSectionStillReadable();
    return {
      ...pageOf(
        windowV2 ? items.map((l) => ({ ...l, windowRounding: null })) : items,
        page,
        pageSize
      ),
      ...(sectionReadStamp ? { sectionReadStamp } : {}),
    };
  }
  const calculationId = raw.calculationId
    ? id.parse(raw.calculationId)
    : payroll.currentCalculationId;
  const where = and(
    eq(hrPayrollCalculation.companyId, ctx.companyId),
    eq(hrPayrollCalculation.payrollId, payroll.id),
    eq(hrPayrollCalculation.id, calculationId ?? '')
  )!;
  const [exists] = await db()
    .select({ id: hrPayrollCalculation.id })
    .from(hrPayrollCalculation)
    .where(where);
  if (!exists) throw new HrError('Payroll calculation not found.', 404);
  if (view === 'lines') {
    const condition = and(
      eq(hrPayrollCalculationLine.companyId, ctx.companyId),
      eq(hrPayrollCalculationLine.calculationId, exists.id)
    )!;
    const [rows, counts] = await readBatch<
      [Array<{ lineJson: string }>, Array<{ n: number }>]
    >([
      db()
        .select({ lineJson: hrPayrollCalculationLine.lineJson })
        .from(hrPayrollCalculationLine)
        .where(condition)
        .orderBy(asc(hrPayrollCalculationLine.ordinal))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(hrPayrollCalculationLine)
        .where(condition),
    ]);
    const events: Array<typeof hrPayrollComponentAllocation.$inferSelect> =
      payroll.windowId
        ? await db()
            .select()
            .from(hrPayrollComponentAllocation)
            .where(
              and(
                eq(hrPayrollComponentAllocation.companyId, ctx.companyId),
                eq(hrPayrollComponentAllocation.payrollId, payroll.id),
                eq(hrPayrollComponentAllocation.calculationId, exists.id),
                eq(hrPayrollComponentAllocation.kind, 'allocation')
              )
            )
        : [];
    const checked = await validateAllocationRows(ctx, payroll, events);
    const items = rows.map((r) => {
      const l = JSON.parse(r.lineJson) as PayrollWindowsLine;
      const event = events.find(
        (e) => JSON.parse(e.allocationJson).componentKey === l.key
      );
      const rounding = event
        ? checked.get(event.id)!
        : payroll.windowId
          ? validateFrozenWindowRounding(l.windowRounding, l)
          : null;
      if (
        payroll.windowId &&
        payroll.reviewedAt !== null &&
        exists.id === payroll.currentCalculationId &&
        !event
      )
        throw invalidWindowRounding();
      if (payroll.windowId && !rounding)
        throw new HrError(
          'Monthly payroll allocation history is unavailable or invalid.',
          409
        );
      return {
        ...l,
        managementReason: management ? l.managementReason : null,
        ...(windowV2
          ? {
              windowRounding: rounding
                ? management
                  ? rounding
                  : employeeRounding(rounding)
                : null,
            }
          : {}),
      };
    });
    await assertSectionStillReadable();
    return {
      items,
      total: Number(counts[0]?.n ?? 0),
      page,
      pageSize,
      ...(sectionReadStamp ? { sectionReadStamp } : {}),
    };
  }
  const field =
    view === 'sources'
      ? 'sources'
      : view === 'timeProvenances'
        ? 'provenances'
        : view === 'timeSlices'
          ? 'slices'
          : null;
  if (!field) throw new HrError('Unknown payroll section.');
  let filter = sql`1`;
  if (raw.provenanceId && view === 'timeSlices')
    filter = sql`json_extract(j.value,'$.provenanceId')=${id.parse(raw.provenanceId)}`;
  if (raw.lineId && view === 'sources')
    filter = sql`exists(select 1 from json_each(j.value,'$.componentKeys') k where k.value=${id.parse(raw.lineId)})`;
  const relation = sql`${hrPayrollCalculation}, json_each(${hrPayrollCalculation.resultJson},${`$.${field}`}) j`;
  const [rows, counts] = await readBatch<
    [Array<{ value: string }>, Array<{ n: number }>]
  >([
    db()
      .select({ value: sql<string>`j.value` })
      .from(relation)
      .where(and(where, filter))
      .orderBy(sql`cast(j.key as integer)`)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(relation)
      .where(and(where, filter)),
  ]);
  let items = rows.map((r) => JSON.parse(r.value));
  if (view === 'sources') {
    items = await safePayrollSources(ctx, items);
    items = items.map((r) => ({
      ...r,
      adopted: payroll.status === 'approved',
    }));
  }
  await assertSectionStillReadable();
  await current(ctx);
  return {
    items,
    total: Number(counts[0]?.n ?? 0),
    page,
    pageSize,
    ...(sectionReadStamp ? { sectionReadStamp } : {}),
  };
}
