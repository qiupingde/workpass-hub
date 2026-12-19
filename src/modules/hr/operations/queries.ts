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
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollLineage,
  hrPayrollObligation,
} from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';
import { safePayrollSnapshotJson } from '@/lib/hr-payroll-snapshot-display';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  permissionGuard,
  requirePerson,
  timesheetScope,
  validateAssignment,
} from '../core';
import {
  adjustmentPayablePeriod,
  requireV3Collection,
} from '../payroll-adjustments/compatibility';
import { currentObligation } from '../payroll-adjustments/financial';
import { payrollSnapshot } from '../payroll-settlement/read-model';
import { current, HrError, period } from '../payroll-settlement/shared';
import { requireV1PayrollCollection } from '../payroll-windows/compatibility';
import { fullAdvanceCashIsProven } from './advance-cash-guard';
import { legacyPayrollMakers } from './payroll-commands';
import { today } from './shared';

export async function getOperations(
  ctx: HrContext,
  options: {
    time?: boolean;
    finance?: boolean;
    personId?: string;
    /** Most recent timesheets only; list screens page through listTimesheets. */
    timesheetLimit?: number;
    payrollRepresentation?: 'windows_v2';
    settlementRepresentation?: 'adjustments_v3';
  } = {}
) {
  const timesheetQuery = () =>
    db()
      .select()
      .from(hrTimesheet)
      .where(
        and(
          eq(hrTimesheet.companyId, ctx.companyId),
          timesheetScope(ctx),
          options.personId
            ? eq(hrTimesheet.personId, options.personId)
            : undefined
        )
      )
      .orderBy(desc(hrTimesheet.date), desc(hrTimesheet.createdAt));
  const timesheets: Array<typeof hrTimesheet.$inferSelect> =
    ctx.permissions.includes('time.read') && options.time !== false
      ? await (options.timesheetLimit
          ? timesheetQuery().limit(options.timesheetLimit)
          : timesheetQuery())
      : [];
  if (!ctx.permissions.includes('finance.read') || options.finance === false)
    return {
      timesheets,
      advances: [],
      payrolls: [],
      allocations: [],
      payments: [],
    };
  const payrollWhere = and(
    eq(hrPayroll.companyId, ctx.companyId),
    options.personId ? eq(hrPayroll.personId, options.personId) : undefined
  )!;
  if (!options.payrollRepresentation)
    await requireV1PayrollCollection(ctx, payrollWhere);
  await requireV3Collection(
    ctx,
    payrollWhere,
    options.settlementRepresentation
  );
  const [advances, payrolls, allocations, payments] = await Promise.all([
    db()
      .select({
        ...getTableColumns(hrAdvance),
        cashVerified: sql<number>`case when ${fullAdvanceCashIsProven(today())} then 1 else 0 end`,
        // Explicit outer qualification is required: Drizzle may unqualify a
        // selected column, making `id` refer to the audit row in the subquery.
        viewerIsMaker: sql<number>`case when exists (select 1 from ${hrAuditLog} a where a.company_id=${ctx.companyId} and a.entity_type='advance' and a.entity_id="hr_advance"."id" and a.action in ('advance.create','advance.save') and a.actor_user_id=${ctx.userId}) then 1 else 0 end`,
      })
      .from(hrAdvance)
      .where(
        and(
          eq(hrAdvance.companyId, ctx.companyId),
          options.personId
            ? eq(hrAdvance.personId, options.personId)
            : undefined
        )
      )
      .orderBy(desc(hrAdvance.createdAt)),
    db()
      .select()
      .from(hrPayroll)
      .where(
        and(
          eq(hrPayroll.companyId, ctx.companyId),
          options.personId
            ? eq(hrPayroll.personId, options.personId)
            : undefined
        )
      )
      .orderBy(desc(hrPayroll.period)),
    db()
      .select()
      .from(hrAllocation)
      .where(
        and(
          eq(hrAllocation.companyId, ctx.companyId),
          options.personId
            ? eq(hrAllocation.personId, options.personId)
            : undefined
        )
      )
      .orderBy(desc(hrAllocation.createdAt)),
    db()
      .select()
      .from(hrPayment)
      .where(
        and(
          eq(hrPayment.companyId, ctx.companyId),
          options.personId
            ? eq(hrPayment.personId, options.personId)
            : undefined
        )
      )
      .orderBy(desc(hrPayment.paidOn)),
  ]);
  const windows: Array<typeof hrPayrollWindow.$inferSelect> =
    options.payrollRepresentation
      ? await db()
          .select()
          .from(hrPayrollWindow)
          .where(
            sql`${hrPayrollWindow.companyId}=${ctx.companyId} and ${hrPayrollWindow.id} in(select value from json_each(${JSON.stringify(payrolls.flatMap((p: typeof hrPayroll.$inferSelect) => (p.windowId ? [p.windowId] : [])))}))`
          )
      : [];
  if (!options.payrollRepresentation)
    await requireV1PayrollCollection(ctx, payrollWhere);
  const adoptedRows: Array<typeof hrPayrollObligation.$inferSelect> = await db()
    .select()
    .from(hrPayrollObligation)
    .where(eq(hrPayrollObligation.companyId, ctx.companyId));
  const originalLineages: Array<{ originalPayrollId: string }> = await db()
    .select({ originalPayrollId: hrPayrollLineage.originalPayrollId })
    .from(hrPayrollLineage)
    .where(eq(hrPayrollLineage.companyId, ctx.companyId));
  const adoptedIds = new Set([
    ...adoptedRows.map((o) => o.payrollId),
    ...originalLineages.map((l) => l.originalPayrollId),
  ]);
  const balances = new Map<string, number>();
  for (const p of payrolls as Array<typeof hrPayroll.$inferSelect>)
    if (p.adjustmentCaseId || adoptedIds.has(p.id)) {
      if (balances.has(p.id)) continue;
      const captured = await currentObligation(ctx, p);
      for (const o of captured.settlement?.obligations ?? [])
        balances.set(o.payrollId, o.balanceCents);
    }
  const payablePeriods = new Map<
    string,
    Awaited<ReturnType<typeof adjustmentPayablePeriod>>
  >();
  for (const p of payrolls as Array<typeof hrPayroll.$inferSelect>)
    if (p.adjustmentCaseId)
      payablePeriods.set(p.id, await adjustmentPayablePeriod(ctx, p));
  const makers = ctx.permissions.includes('payroll.approve')
    ? await legacyPayrollMakers(
        ctx,
        (payrolls as Array<typeof hrPayroll.$inferSelect>)
          .filter((p) => p.status === 'draft' && p.mode === 'legacy_manual')
          .map((p) => p.id)
      )
    : new Set<string>();
  await current(ctx);
  // An internally staged instalment is not yet represented by this legacy
  // projection. Never label its real cash as zero or as fully disbursed.
  if (
    advances.some((a: typeof hrAdvance.$inferSelect) =>
      [
        'installment_pending',
        'installment_complete',
        'installment_reversed',
      ].includes(a.status)
    )
  )
    throw new HrError('Advance cash evidence requires a newer client.', 409);
  return {
    timesheets,
    advances: advances.map(
      (
        a: typeof hrAdvance.$inferSelect & {
          cashVerified: number;
          viewerIsMaker: number;
        }
      ) => {
        const related = allocations.filter(
          (item: typeof hrAllocation.$inferSelect) => item.advanceId === a.id
        );
        const sum = (status: string) =>
          related
            .filter(
              (item: typeof hrAllocation.$inferSelect) => item.status === status
            )
            .reduce(
              (total: number, item: typeof hrAllocation.$inferSelect) =>
                total + item.amountCents,
              0
            );
        const settledCents = sum('settled'),
          reservedCents = sum('reserved');
        const availableCents =
          a.status === 'disbursed'
            ? Number(a.cashVerified) === 1
              ? a.amountCents - a.refundedCents - a.allocatedCents
              : null
            : 0;
        const {
          cashVerified: _cashVerified,
          viewerIsMaker: _viewerIsMaker,
          ...publicAdvance
        } = a;
        return {
          ...publicAdvance,
          // Advisory only: approval repeats these checks in its transaction.
          canApprove:
            a.status === 'draft' &&
            ctx.permissions.includes('payroll.approve') &&
            a.createdBy !== ctx.userId &&
            a.personId !== ctx.personId &&
            Number(a.viewerIsMaker) === 0,
          cashEvidenceStatus:
            a.status !== 'disbursed'
              ? ('not_disbursed' as const)
              : Number(a.cashVerified) === 1
                ? ('verified' as const)
                : ('review_required' as const),
          settledCents,
          reservedCents,
          availableCents,
          remainingCents: availableCents,
          outstandingCents:
            a.status === 'disbursed'
              ? Number(a.cashVerified) === 1
                ? a.amountCents - a.refundedCents - settledCents
                : null
              : 0,
        };
      }
    ),
    payrolls: payrolls.map((p: typeof hrPayroll.$inferSelect) => {
      const window = windows.find((w) => w.id === p.windowId);
      if (
        p.windowId &&
        (!window ||
          window.companyId !== p.companyId ||
          window.personId !== p.personId ||
          window.postingMonth !== p.period)
      )
        throw new HrError('Payroll window not found.', 409);
      const snapshot = p.windowId
        ? payrollSnapshot(p)
        : p.snapshotJson
          ? JSON.parse(p.snapshotJson)
          : null;
      const monthly = period(p.period, 'UTC');
      const netCents =
        snapshot?.netCents ??
        p.grossCents - p.otherDeductionsCents - p.allocatedCents;
      return {
        ...p,
        snapshotJson: safePayrollSnapshotJson(p.snapshotJson),
        ...(options.payrollRepresentation
          ? {
              settlementKind: p.adjustmentCaseId
                ? 'adjustment_payable'
                : window
                  ? 'regular_window'
                  : p.mode === 'source'
                    ? 'source_month'
                    : 'legacy_month',
              actualStartOn:
                payablePeriods.get(p.id)?.startOn ??
                window?.startOn ??
                monthly.startOn,
              actualEndOn:
                payablePeriods.get(p.id)?.endOn ??
                window?.endOn ??
                monthly.endOn,
              postingMonth: p.period,
              scheduledPayOn:
                payablePeriods.get(p.id)?.scheduledPayOn ??
                window?.scheduledPayOn ??
                null,
            }
          : {}),
        netCents,
        // Server-side maker-checker hint; payroll.approve re-checks it atomically.
        canApprove:
          p.status === 'draft' &&
          p.mode === 'legacy_manual' &&
          !p.adjustmentCaseId &&
          ctx.permissions.includes('payroll.approve') &&
          p.createdBy !== ctx.userId &&
          p.personId !== ctx.personId &&
          !makers.has(p.id),
        historicalAllocatedCents: snapshot?.allocatedCents ?? p.allocatedCents,
        unpaidCents:
          p.status === 'approved'
            ? (balances.get(p.id) ?? netCents - p.paidCents)
            : 0,
      };
    }),
    allocations,
    payments,
  };
}
