import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrLeaveSourceMonthActive,
  hrLeaveSourceMonthAssignment,
} from '@/config/db/hr-leave-source-month-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollLineage,
} from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollCalculation } from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { HrContext } from '@/config/hr/types';

import { assertPermission, permissionGuard } from '../core';
import {
  payrollSnapshot,
  payrollTotals,
} from '../payroll-settlement/read-model';
import {
  current,
  HrError,
  month,
  setCondition,
} from '../payroll-settlement/shared';
import { verifiedComparisonAdjustment } from './comparison-adjustment';
import { verifiedComparisonLeaveSource } from './comparison-leave-source';
import { executePackedSelect } from './packed-select';

const saved = z
  .object({
    totals: z.object({
      currency: z.literal('SGD'),
      grossCents: z.number().int().nonnegative(),
      otherDeductionsCents: z.number().int().nonnegative(),
      allocatedCents: z.number().int().nonnegative(),
      netCents: z.number().int().nonnegative(),
    }),
    lines: z
      .array(
        z.object({
          type: z.enum(['earning', 'deduction']),
          category: z.string().min(1).max(80),
          label: z.string().min(1).max(200),
          systemLabel: z.literal('expense_claim').optional(),
          amountCents: z.number().int().nonnegative(),
        })
      )
      .max(250),
  })
  .passthrough();
function previousMonth(value: string) {
  const [y, m] = value.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
/** Finance-only comparison of approved frozen original payrolls by posting month. */
export async function payrollComparison(
  ctx: HrContext,
  raw: Record<string, unknown>
) {
  await current(ctx);
  assertPermission(ctx, 'finance.read');
  if (raw.scope !== 'management')
    throw new HrError('Management scope is required.', 403);
  const selected = month.parse(raw.postingMonth),
    prior = previousMonth(selected);
  if (!/^20\d\d-|^21\d\d-/.test(prior))
    throw new HrError(
      'Previous posting month is outside the supported range.',
      400
    );
  const months = [prior, selected];
  const read = () =>
    db()
      .select({
        ...getTableColumns(hrPayroll),
        priorAdjustment: sql<number>`exists(select 1 from ${hrPayrollAdjustment} a where a.company_id=${ctx.companyId} and a.status='approved' and a.posting_month=${prior})`,
        currentAdjustment: sql<number>`exists(select 1 from ${hrPayrollAdjustment} a where a.company_id=${ctx.companyId} and a.status='approved' and a.posting_month=${selected})`,
        sourceCount: sql<number>`(select count(*) from ${hrLeaveSourcePosting} s where s.company_id=${ctx.companyId})`,
        unassignedSource: sql<number>`exists(select 1 from ${hrLeaveSourcePosting} s where s.company_id=${ctx.companyId} and not exists(select 1 from ${hrLeaveSourceMonthActive} active join ${hrLeaveSourceMonthAssignment} a on a.id=active.assignment_id and a.company_id=active.company_id and a.posting_id=active.posting_id where active.company_id=s.company_id and active.posting_id=s.id and a.person_id=s.person_id and a.payroll_id=s.payroll_id and a.correction_id=s.correction_id and a.lineage_id=s.lineage_id and a.source_fingerprint=s.target_fingerprint and a.status='approved'))`,
        calculationResult: hrPayrollCalculation.resultJson,
        calculationOwner: hrPayrollCalculation.personId,
        calculationPayroll: hrPayrollCalculation.payrollId,
        windowStart: hrPayrollWindow.startOn,
        windowEnd: hrPayrollWindow.endOn,
        windowMonth: hrPayrollWindow.postingMonth,
        windowOwner: hrPayrollWindow.personId,
        hasUnknownRange: sql<number>`exists(select 1 from ${hrPayroll} other left join ${hrPayrollWindow} other_window on other_window.id=other.window_id and other_window.company_id=other.company_id where other.company_id=${ctx.companyId} and other.person_id=${hrPayroll.personId} and other.status='approved' and other.id<>${hrPayroll.id} and other.adjustment_case_id is null and (other.window_id is null or other_window.id is null or other_window.person_id<>other.person_id))`,
        hasOverlap: sql<number>`exists(select 1 from ${hrPayroll} other join ${hrPayrollWindow} other_window on other_window.id=other.window_id and other_window.company_id=other.company_id and other_window.person_id=other.person_id where other.company_id=${ctx.companyId} and other.person_id=${hrPayroll.personId} and other.status='approved' and other.id<>${hrPayroll.id} and other.adjustment_case_id is null and other_window.start_on<=${hrPayrollWindow.endOn} and other_window.end_on>=${hrPayrollWindow.startOn})`,
        hasLineage: sql<number>`exists(select 1 from ${hrPayrollLineage} l where l.company_id=${ctx.companyId} and l.original_payroll_id=${hrPayroll.id})`,
      })
      .from(hrCompany)
      .leftJoin(
        hrPayroll,
        and(
          eq(hrPayroll.companyId, hrCompany.id),
          inArray(hrPayroll.period, months),
          eq(hrPayroll.status, 'approved')
        )
      )
      .leftJoin(
        hrPayrollCalculation,
        and(
          eq(hrPayrollCalculation.id, hrPayroll.currentCalculationId),
          eq(hrPayrollCalculation.companyId, ctx.companyId)
        )
      )
      .leftJoin(
        hrPayrollWindow,
        and(
          eq(hrPayrollWindow.id, hrPayroll.windowId),
          eq(hrPayrollWindow.companyId, ctx.companyId)
        )
      )
      .where(eq(hrCompany.id, ctx.companyId))
      .orderBy(asc(hrPayroll.period), asc(hrPayroll.id))
      .limit(1001);
  type ComparisonRow = typeof hrPayroll.$inferSelect & {
    calculationResult: string | null;
    calculationOwner: string | null;
    calculationPayroll: string | null;
    windowStart: string | null;
    windowEnd: string | null;
    windowMonth: string | null;
    windowOwner: string | null;
    hasUnknownRange: number;
    hasOverlap: number;
    hasLineage: number;
  };
  const resultRows: Array<
    ComparisonRow & {
      priorAdjustment: number;
      currentAdjustment: number;
      unassignedSource: number;
      sourceCount: number;
    }
  > = await read();
  if (!resultRows.length) throw new HrError('Company not found.', 404);
  const rows = resultRows.filter((r) => r.id !== null);
  const flags = resultRows[0];
  if (rows.length > 1000)
    throw new HrError('Too many approved payrolls for this comparison.', 409);
  const casesWhere = and(
    eq(hrPayrollAdjustment.companyId, ctx.companyId),
    eq(hrPayrollAdjustment.status, 'approved'),
    inArray(hrPayrollAdjustment.postingMonth, months)
  )!;
  const cases: Array<typeof hrPayrollAdjustment.$inferSelect> = await db()
    .select()
    .from(hrPayrollAdjustment)
    .where(casesWhere)
    .orderBy(asc(hrPayrollAdjustment.id))
    .limit(2);
  let adjustment: Awaited<ReturnType<typeof verifiedComparisonAdjustment>> =
    null;
  if (cases.length === 1 && rows.length <= 2 && !flags.sourceCount)
    adjustment = await verifiedComparisonAdjustment(ctx, cases[0]);
  let source: Awaited<ReturnType<typeof verifiedComparisonLeaveSource>> = null;
  if (
    flags.sourceCount === 1 &&
    !flags.unassignedSource &&
    cases.length === 0 &&
    rows.length <= 1
  )
    source = await verifiedComparisonLeaveSource(ctx);
  if (source && rows.some((r) => r.id !== source!.originalPayrollId))
    source = null;
  // One proved correction is supported only when no unrelated payroll participates.
  if (
    adjustment &&
    rows.some(
      (r) =>
        r.id !== adjustment!.originalPayrollId &&
        r.adjustmentCaseId !== adjustment!.caseId
    )
  )
    adjustment = null;
  let adjustmentRangeProblem: 'unknown_range' | 'overlap' | null = null;
  const candidate = adjustment ?? source;
  if (candidate) {
    const a = candidate;
    const [range] = await db()
      .select({
        unknown: sql<number>`exists(select 1 from ${hrPayroll} other left join ${hrPayrollWindow} w on w.id=other.window_id and w.company_id=other.company_id where other.company_id=${ctx.companyId} and other.person_id=${a.personId} and other.status='approved' and other.id<>${a.originalPayrollId} and other.adjustment_case_id is null and (other.window_id is null or w.id is null or w.person_id<>other.person_id))`,
        overlap: sql<number>`exists(select 1 from ${hrPayroll} other join ${hrPayrollWindow} w on w.id=other.window_id and w.company_id=other.company_id and w.person_id=other.person_id where other.company_id=${ctx.companyId} and other.person_id=${a.personId} and other.status='approved' and other.id<>${a.originalPayrollId} and other.adjustment_case_id is null and w.start_on<=${a.originalPeriod.endOn} and w.end_on>=${a.originalPeriod.startOn})`,
      })
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId));
    if (!range || range.unknown || range.overlap) {
      adjustmentRangeProblem = range?.unknown ? 'unknown_range' : 'overlap';
      adjustment = null;
      source = null;
    }
  }

  const results = months.map((postingMonth) => {
    const selectedRows = rows.filter((r) => r.period === postingMonth);
    const unsupported = (
      reason:
        | 'legacy_or_adjustment'
        | 'currency'
        | 'correction'
        | 'missing_snapshot'
        | 'unknown_range'
        | 'unassigned_source'
        | 'source_unsupported'
        | 'overlap'
        | 'invalid_totals'
    ) => ({
      postingMonth,
      state: 'unsupported' as const,
      reason,
      personCount: null,
      basePayrollCount: null,
      netCents: null,
      grossCents: null,
      otherDeductionsCents: null,
      allocatedCents: null,
      items: [],
    });
    if (flags.unassignedSource) return unsupported('unassigned_source');
    if (flags.sourceCount && !source)
      return unsupported(adjustmentRangeProblem ?? 'source_unsupported');
    const leaveSource = source?.postingMonth === postingMonth ? source : null;
    const correction =
      adjustment?.postingMonth === postingMonth ? adjustment : null;
    if (
      (postingMonth === prior
        ? flags.priorAdjustment
        : flags.currentAdjustment) &&
      !correction
    )
      return unsupported(adjustmentRangeProblem ?? 'correction');
    if (selectedRows.length === 0 && !correction && !leaveSource)
      return {
        postingMonth,
        state: 'empty' as const,
        reason: null,
        personCount: null,
        basePayrollCount: null,
        netCents: null,
        grossCents: null,
        otherDeductionsCents: null,
        allocatedCents: null,
        items: [],
      };
    const groups = new Map<
        string,
        {
          type: string;
          category: string;
          label: string;
          systemLabel: 'expense_claim' | null;
          amountCents: number;
          payrollIds: string[];
          adjustmentIds: string[];
          leaveSourceIds: string[];
        }
      >(),
      persons = new Set<string>(),
      ranges = new Map<string, Array<{ start: string; end: string }>>();
    let netCents = 0,
      grossCents = 0,
      otherDeductionsCents = 0,
      allocatedCents = 0,
      basePayrollCount = 0;
    for (const r of selectedRows) {
      if (correction && r.adjustmentCaseId === correction.caseId) continue;
      if (r.mode !== 'source' || r.adjustmentCaseId)
        return unsupported('legacy_or_adjustment');
      if (r.currency !== 'SGD') return unsupported('currency');
      if (
        !r.currentCalculationId ||
        !r.calculationResult ||
        r.calculationOwner !== r.personId ||
        r.calculationPayroll !== r.id
      )
        return unsupported('missing_snapshot');
      if (!r.windowId || r.hasUnknownRange) return unsupported('unknown_range');
      if (r.hasOverlap) return unsupported('overlap');
      if (r.windowId) {
        if (
          !r.windowStart ||
          !r.windowEnd ||
          r.windowMonth !== r.period ||
          r.windowOwner !== r.personId
        )
          return unsupported('missing_snapshot');
        const rs = ranges.get(r.personId) ?? [];
        if (rs.some((x) => x.start <= r.windowEnd! && r.windowStart! <= x.end))
          return unsupported('overlap');
        rs.push({ start: r.windowStart, end: r.windowEnd });
        ranges.set(r.personId, rs);
      } else {
        if (ranges.has(r.personId)) return unsupported('overlap');
        ranges.set(r.personId, [{ start: '0000', end: '9999' }]);
      }
      let parsed: z.infer<typeof saved>;
      try {
        parsed = saved.parse(JSON.parse(r.calculationResult));
        payrollSnapshot(r);
      } catch {
        return unsupported('missing_snapshot');
      }
      const totals = payrollTotals(r);
      if (JSON.stringify(parsed.totals) !== JSON.stringify(totals))
        return unsupported('invalid_totals');
      const earning = parsed.lines
          .filter((x) => x.type === 'earning')
          .reduce((n, x) => n + x.amountCents, 0),
        deduction = parsed.lines
          .filter((x) => x.type === 'deduction')
          .reduce((n, x) => n + x.amountCents, 0);
      if (
        earning !== totals.grossCents ||
        deduction !== totals.otherDeductionsCents
      )
        return unsupported('invalid_totals');
      basePayrollCount++;
      persons.add(r.personId);
      netCents += totals.netCents;
      grossCents += totals.grossCents;
      otherDeductionsCents += totals.otherDeductionsCents;
      allocatedCents += totals.allocatedCents;
      if (
        ![netCents, grossCents, otherDeductionsCents, allocatedCents].every(
          Number.isSafeInteger
        ) ||
        netCents !== grossCents - otherDeductionsCents - allocatedCents
      )
        return unsupported('invalid_totals');
      for (const l of parsed.lines) {
        const key = JSON.stringify([
            l.type,
            l.category,
            l.label,
            l.systemLabel ?? null,
          ]),
          g = groups.get(key) ?? {
            type: l.type,
            category: l.category,
            label: l.label,
            systemLabel: l.systemLabel ?? null,
            amountCents: 0,
            payrollIds: [],
            adjustmentIds: [] as string[],
            leaveSourceIds: [] as string[],
          };
        g.amountCents += l.amountCents;
        if (!Number.isSafeInteger(g.amountCents))
          return unsupported('invalid_totals');
        if (!g.payrollIds.includes(r.id)) g.payrollIds.push(r.id);
        groups.set(key, g);
      }
    }
    if (correction) {
      persons.add(correction.personId);
      for (const l of correction.lines) {
        const delta = l.targetCents! - l.beforeCents!;
        if (!delta) continue;
        if (l.type === 'earning') grossCents += delta;
        else otherDeductionsCents += delta;
        const key = JSON.stringify([l.type, l.category, l.label, null]),
          g = groups.get(key) ?? {
            type: l.type,
            category: l.category,
            label: l.label,
            systemLabel: null,
            amountCents: 0,
            payrollIds: [],
            adjustmentIds: [] as string[],
            leaveSourceIds: [] as string[],
          };
        g.amountCents += delta;
        if (!g.adjustmentIds.includes(correction.caseId))
          g.adjustmentIds.push(correction.caseId);
        groups.set(key, g);
      }
      netCents += correction.netDelta;
      if (
        ![
          netCents,
          grossCents,
          otherDeductionsCents,
          allocatedCents,
          ...[...groups.values()].map((x) => x.amountCents),
        ].every(Number.isSafeInteger) ||
        netCents !== grossCents - otherDeductionsCents - allocatedCents
      )
        return unsupported('invalid_totals');
    }
    if (leaveSource) {
      persons.add(leaveSource.personId);
      otherDeductionsCents -= leaveSource.netDelta;
      netCents += leaveSource.netDelta;
      const key = JSON.stringify([
          'deduction',
          'unpaid_leave',
          'Unpaid leave',
          null,
        ]),
        g = groups.get(key) ?? {
          type: 'deduction',
          category: 'unpaid_leave',
          label: 'Unpaid leave',
          systemLabel: null,
          amountCents: 0,
          payrollIds: [] as string[],
          adjustmentIds: [] as string[],
          leaveSourceIds: [] as string[],
        };
      g.amountCents -= leaveSource.netDelta;
      g.leaveSourceIds.push(leaveSource.caseId);
      groups.set(key, g);
      if (
        ![
          netCents,
          grossCents,
          otherDeductionsCents,
          allocatedCents,
          g.amountCents,
        ].every(Number.isSafeInteger) ||
        netCents !== grossCents - otherDeductionsCents - allocatedCents
      )
        return unsupported('invalid_totals');
    }
    return {
      postingMonth,
      state: 'available' as const,
      reason: null,
      personCount: persons.size,
      basePayrollCount,
      netCents,
      grossCents,
      otherDeductionsCents,
      allocatedCents,
      items: [...groups.values()].sort(
        (a, b) =>
          a.type.localeCompare(b.type) ||
          a.category.localeCompare(b.category) ||
          a.label.localeCompare(b.label)
      ),
    };
  });
  await current(ctx);
  assertPermission(ctx, 'finance.read');
  const again = await read();
  if (JSON.stringify(resultRows) !== JSON.stringify(again))
    throw new HrError(
      'Payroll comparison changed. Refresh and try again.',
      409
    );
  await current(ctx);
  assertPermission(ctx, 'finance.read');
  const proof = adjustment ?? source;
  if (proof) {
    const pguard = permissionGuard(ctx) as any;
    const payrollWhere = and(
      eq(hrPayroll.companyId, ctx.companyId),
      inArray(hrPayroll.period, months),
      eq(hrPayroll.status, 'approved')
    )!;
    const selectedWindows = rows.filter(
      (r) => r.windowId && !r.adjustmentCaseId
    );
    const originGuard = sql`exists(select 1 from ${hrPayroll} p join ${hrPayrollWindow} w on w.id=p.window_id and w.company_id=p.company_id and w.person_id=p.person_id where p.id=${proof.originalPayrollId} and p.company_id=${ctx.companyId} and p.person_id=${proof.personId} and w.id=${proof.originalPeriod.windowId} and w.start_on=${proof.originalPeriod.startOn} and w.end_on=${proof.originalPeriod.endOn} and w.posting_month=${proof.originalPeriod.postingMonth})`;
    const windowsForCheck = [
      ...selectedWindows.map((r) => ({
        id: r.id,
        personId: r.personId,
        windowStart: r.windowStart,
        windowEnd: r.windowEnd,
      })),
      {
        id: proof.originalPayrollId,
        personId: proof.personId,
        windowStart: proof.originalPeriod.startOn,
        windowEnd: proof.originalPeriod.endOn,
      },
    ];
    const overlapGuards = windowsForCheck.map(
      (r) =>
        sql`not exists(select 1 from ${hrPayroll} other left join ${hrPayrollWindow} w on w.id=other.window_id and w.company_id=other.company_id where other.company_id=${ctx.companyId} and other.person_id=${r.personId} and other.status='approved' and other.id<>${r.id} and other.adjustment_case_id is null and (other.window_id is null or w.id is null or w.person_id<>other.person_id or (w.start_on<=${r.windowEnd} and w.end_on>=${r.windowStart})))`
    );
    const verification = db()
      .select({ id: hrCompany.id })
      .from(hrCompany)
      .where(
        and(
          eq(hrCompany.id, ctx.companyId),
          pguard.require,
          setCondition(hrPayroll, payrollWhere, rows, [
            'id',
            'companyId',
            'personId',
            'period',
            'mode',
            'currentCalculationId',
            'windowId',
            'adjustmentCaseId',
            'grossCents',
            'otherDeductionsCents',
            'allocatedCents',
            'currency',
            'status',
            'snapshotJson',
            'version',
          ]),
          setCondition(hrPayrollAdjustment, casesWhere, cases, [
            'id',
            'companyId',
            'personId',
            'originalPayrollId',
            'lineageId',
            'status',
            'postingMonth',
            'scheduledPayOn',
            'currentCalculationId',
            'version',
          ]),
          ...(source
            ? []
            : [
                sql`not exists(select 1 from ${hrLeaveSourcePosting} s where s.company_id=${ctx.companyId})`,
              ]),
          originGuard,
          ...overlapGuards,
          ...proof.guards
        )
      );
    const [verified] = await executePackedSelect(
      db().$client,
      verification.toSQL()
    );
    if (!verified)
      throw new HrError(
        'Payroll comparison changed. Refresh and try again.',
        409
      );
  }
  const [previous, currentPeriod] = results;
  return {
    basis: 'approved_original_and_verified_adjustment_posting_month_v2',
    currency: 'SGD',
    previous,
    current: currentPeriod,
    changePercent:
      previous.state === 'available' &&
      currentPeriod.state === 'available' &&
      !!previous.basePayrollCount &&
      !!currentPeriod.basePayrollCount &&
      previous.netCents !== null &&
      previous.netCents > 0 &&
      currentPeriod.netCents !== null &&
      currentPeriod.netCents >= 0
        ? ((currentPeriod.netCents - previous.netCents) / previous.netCents) *
          100
        : null,
  };
}
