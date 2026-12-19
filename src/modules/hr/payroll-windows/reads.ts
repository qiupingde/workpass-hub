import { and, desc, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrLeaveSourcePublication } from '@/config/db/hr-leave-source-publication-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollAdjustmentPublication } from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollPublication,
} from '@/config/db/hr-payroll-settlement-schema';
import {
  hrPayrollComponentAllocation,
  hrPayrollWindow,
} from '@/config/db/hr-payroll-window-schema';
import { hrWorkQuantityStatement } from '@/config/db/hr-work-quantity-schema';
import type {
  PayrollSettlementConfiguration,
  PayrollSettlementPage,
} from '@/config/hr/payroll-settlement';
import type {
  PayrollWindowDeferredAllowance,
  PayrollWindowPeriod,
  PayrollWindowRounding,
  PayrollWindowsDetail,
  PayrollWindowsSummary,
} from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { canDiscloseSettlement } from '../payroll-adjustments/access';
import {
  adjustmentPayablePeriod,
  requireEmployeeFinancialV4,
  requireSettlementRepresentation,
  requireV3Collection,
  requireV3Payroll,
} from '../payroll-adjustments/compatibility';
import {
  currentObligation,
  settlementDto,
  unavailableSettlement,
} from '../payroll-adjustments/financial';
import { readPublishedFinancialSnapshot } from '../payroll-adjustments/public-financial';
import {
  employeePayrollCondition,
  requirePayrollRead,
} from '../payroll-settlement/access';
import { finalEmployeeAuthorization } from '../payroll-settlement/publication-final';
import { currentPayment } from '../payroll-settlement/read-model';
import { listPayrolls, readPayroll } from '../payroll-settlement/read-payrolls';
import { getPayrollSettlement } from '../payroll-settlement/reads';
import { bindPayrollSection } from '../payroll-settlement/section-binding';
import {
  CHANGED,
  current,
  HrError,
  paging,
  period,
  type PayrollRow,
} from '../payroll-settlement/shared';
import { readBatch } from '../read-batch';
import { statementReadCondition } from '../work-quantities/access';
import { payrollComparison } from './comparison';
import { definition, windowRow, type WindowRow } from './control';
import {
  requireWindowAllocationCoverage,
  validateAllocationRows,
} from './frozen-rounding';
import { employeeRounding, prepareWindowReversal } from './ledger';
import { PAYROLL_MONTH_COMPONENT_MAX_CENTS } from './rounding';
import { naturalMonths, parseWindowIntent } from './validation';

async function descriptor(
  ctx: HrContext,
  row: Pick<
    PayrollRow,
    | 'mode'
    | 'period'
    | 'windowId'
    | 'companyId'
    | 'personId'
    | 'adjustmentCaseId'
  >,
  window: WindowRow | undefined,
  timezone: string
): Promise<PayrollWindowPeriod> {
  if (row.adjustmentCaseId)
    return (await adjustmentPayablePeriod(ctx, row as PayrollRow))!;
  if (row.windowId) {
    if (
      !window ||
      window.companyId !== row.companyId ||
      window.personId !== row.personId ||
      window.id !== row.windowId ||
      window.postingMonth !== row.period
    )
      throw new HrError('Payroll window not found.', 404);
    return {
      kind: 'regular_window',
      windowId: window.id,
      startOn: window.startOn,
      endOn: window.endOn,
      postingMonth: window.postingMonth,
      scheduledPayOn: window.scheduledPayOn,
      fixedAllowancePosting: 'month_end',
      naturalMonths: naturalMonths(definition(window)),
      timezone: window.timezone,
    };
  }
  const b = period(row.period, timezone);
  return {
    kind: row.mode === 'source' ? 'source_month' : 'legacy_month',
    windowId: null,
    startOn: b.startOn,
    endOn: b.endOn,
    postingMonth: row.period,
    scheduledPayOn: null,
    naturalMonths: [row.period],
    timezone,
    fixedAllowancePosting: null,
  };
}
async function windowDetail(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<PayrollWindowsDetail> {
  const value = await readPayroll(ctx, raw, true);
  const { payroll, management } = await requirePayrollRead(
    ctx,
    raw.id,
    raw.scope
  );
  if (
    management
      ? payroll.version !== value.version
      : payroll.status !== value.status
  )
    throw new HrError(CHANGED, 409);
  const window = payroll.windowId
    ? await windowRow(ctx, payroll.windowId)
    : undefined;
  const [calculations, counts] = await readBatch<
    [Array<typeof hrPayrollCalculation.$inferSelect>, Array<{ n: number }>]
  >([
    db()
      .select()
      .from(hrPayrollCalculation)
      .where(
        and(
          eq(hrPayrollCalculation.companyId, ctx.companyId),
          eq(hrPayrollCalculation.id, payroll.currentCalculationId ?? '')
        )
      ),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayrollComponentAllocation)
      .where(
        and(
          eq(hrPayrollComponentAllocation.companyId, ctx.companyId),
          eq(hrPayrollComponentAllocation.payrollId, payroll.id)
        )
      ),
  ]);
  const calc = calculations[0],
    saved = calc ? JSON.parse(calc.resultJson) : null;
  const reversal =
    management && window && ['draft', 'approved'].includes(payroll.status)
      ? await prepareWindowReversal(ctx, payroll)
      : null;
  const { period: oldPeriod, periodDetails, intent, ...rest } = value;
  const result: PayrollWindowsDetail = {
    ...rest,
    representation: 'payroll_windows_v2',
    ...(raw.settlementRepresentation === 'adjustments_v3' ||
    raw.settlementRepresentation === 'published_financial_v4'
      ? { settlementRepresentation: raw.settlementRepresentation }
      : {}),
    period: await descriptor(ctx, payroll, window, periodDetails.timezone),
    intent:
      management && calc && window
        ? parseWindowIntent(JSON.parse(calc.inputJson))
        : intent,
    roundingAllocationCount: Number(counts[0]?.n ?? 0),
    deferredAllowanceCount: saved?.deferredAllowances?.length ?? 0,
    voidBlockerCodes:
      management && reversal?.blocked
        ? ['payroll_window_successor_allocation']
        : [],
    canVoid: value.canVoid && !reversal?.blocked,
    canVoidAndReopen: value.canVoidAndReopen && !reversal?.blocked,
    canPrintEmployeePayslip:
      !management &&
      payroll.mode === 'source' &&
      payroll.status === 'approved' &&
      !!window &&
      !payroll.adjustmentCaseId &&
      value.publicationStatus === 'published' &&
      !!value.frozenIdentity,
    canPrintPublishedPayslipAsManager:
      management &&
      payroll.mode === 'source' &&
      payroll.status === 'approved' &&
      window?.kind === 'regular' &&
      !payroll.adjustmentCaseId &&
      value.publicationStatus === 'published' &&
      !!value.frozenIdentity,
    canPublishFinancialSnapshot:
      management &&
      ctx.permissions.includes('payroll.write') &&
      ctx.permissions.includes('finance.read') &&
      payroll.mode === 'source' &&
      payroll.status === 'approved' &&
      !payroll.adjustmentCaseId &&
      value.publicationStatus === 'published',
  };
  if (raw.settlementRepresentation === 'adjustments_v3' && management) {
    const obligation = await currentObligation(ctx, payroll);
    result.adjustmentCaseId = management ? payroll.adjustmentCaseId : null;
    result.canRevalue =
      management &&
      ctx.permissions.includes('payroll.write') &&
      payroll.mode === 'source' &&
      payroll.status === 'approved' &&
      !payroll.bankReservedCents;
    result.adjustmentSettlement =
      obligation.settlement && obligation.lineage
        ? (await canDiscloseSettlement(
            ctx,
            obligation.lineage.id,
            obligation.lineage.originalPayrollId,
            management
          ))
          ? {
              ...settlementDto(obligation.settlement, ctx),
              canRecordReturn:
                management &&
                ctx.permissions.includes('payment.write') &&
                obligation.settlement.point.recoverableCents > 0,
            }
          : unavailableSettlement()
        : null;
    if (obligation.lineage) {
      result.canVoid = false;
      result.canVoidAndReopen = false;
      result.canAllocate = false;
      if (management)
        result.voidBlockerCodes.push('payroll_adjustment_adopted');
    }
    if (payroll.adjustmentCaseId) {
      const [publication] = await db()
        .select()
        .from(hrPayrollAdjustmentPublication)
        .where(
          and(
            eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
            eq(hrPayrollAdjustmentPublication.caseId, payroll.adjustmentCaseId)
          )
        )
        .orderBy(desc(hrPayrollAdjustmentPublication.revision))
        .limit(1);
      result.publicationStatus =
        (publication?.status as 'published' | 'withdrawn' | undefined) ??
        'unpublished';
    }
  }
  const final = await requirePayrollRead(ctx, payroll.id, raw.scope);
  if (
    management
      ? final.payroll.version !== payroll.version
      : final.payroll.status !== payroll.status ||
        final.payroll.snapshotJson !== payroll.snapshotJson ||
        final.payroll.currentCalculationId !== payroll.currentCalculationId
  )
    throw new HrError(CHANGED, 409);
  if (management)
    await requireV3Payroll(ctx, final.payroll, raw.settlementRepresentation);
  const currentFinancial = management
    ? await currentObligation(ctx, final.payroll)
    : undefined;
  result.currentPayment = await currentPayment(
    ctx,
    final.payroll,
    management,
    currentFinancial
  );
  if (
    raw.settlementRepresentation === 'adjustments_v3' &&
    management &&
    currentFinancial
  ) {
    result.adjustmentSettlement = currentFinancial.settlement
      ? result.currentPayment.status === 'unavailable'
        ? unavailableSettlement()
        : {
            ...settlementDto(currentFinancial.settlement, ctx),
            canRecordReturn:
              management &&
              ctx.permissions.includes('payment.write') &&
              currentFinancial.settlement.point.recoverableCents > 0,
          }
      : null;
    if (currentFinancial.lineage) {
      result.canVoid = false;
      result.canVoidAndReopen = false;
      result.canAllocate = false;
    }
  }
  if (
    !management &&
    raw.settlementRepresentation === 'published_financial_v4'
  ) {
    result.adjustmentCaseId = null;
    result.adjustmentSettlement = null;
    result.canRevalue = false;
  }
  if (!management) {
    if (!result.publication || result.publication.status !== 'published')
      throw new HrError(CHANGED, 409);
    const snapshot = await readPublishedFinancialSnapshot(ctx, payroll.id);
    if (
      JSON.stringify(snapshot) !==
      JSON.stringify(result.publishedFinancialSnapshot ?? null)
    )
      throw new HrError(CHANGED, 409);
    await requirePayrollRead(ctx, payroll.id, 'mine');
    const references = JSON.stringify(snapshot?.cases ?? []);
    const sourceReferences = JSON.stringify(snapshot?.sources ?? []);
    const [publication] = await db()
      .select({ id: hrPayrollPublication.id })
      .from(hrPayrollPublication)
      .where(
        and(
          eq(hrPayrollPublication.companyId, ctx.companyId),
          eq(hrPayrollPublication.personId, ctx.personId!),
          eq(hrPayrollPublication.payrollId, payroll.id),
          eq(hrPayrollPublication.id, result.publication.id),
          eq(hrPayrollPublication.status, 'published'),
          eq(hrPayrollPublication.revision, result.publication.revision),
          eq(
            hrPayrollPublication.contentVersion,
            result.publication.contentVersion
          ),
          eq(hrPayrollPublication.version, result.publication.version),
          finalEmployeeAuthorization(ctx),
          sql`not exists(select 1 from json_each(${references}) r where not exists(select 1 from ${hrPayrollAdjustmentPublication} a where a.company_id=${ctx.companyId} and a.person_id=${ctx.personId!} and a.id=json_extract(r.value,'$.publicationId') and a.case_id=json_extract(r.value,'$.caseId') and a.calculation_id=json_extract(r.value,'$.calculationId') and a.status='published'))`,
          sql`not exists(select 1 from json_each(${sourceReferences}) r where not exists(select 1 from ${hrLeaveSourcePublication} p where p.company_id=${ctx.companyId} and p.person_id=${ctx.personId!} and p.payroll_id=${payroll.id} and p.id=json_extract(r.value,'$.publicationId') and p.posting_id=json_extract(r.value,'$.postingId') and p.correction_id=json_extract(r.value,'$.correctionId') and p.status='published'))`
        )
      );
    if (!publication) throw new HrError(CHANGED, 409);
    result.version = result.publication.revision;
    result.publicVersionBasis = 'payroll_publication_revision';
  }
  return result;
}
async function windowList(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<PayrollSettlementPage<PayrollWindowsSummary>> {
  const list = await listPayrolls(ctx, raw, true);
  const ids = JSON.stringify(list.items.map((i) => i.id));
  const [rows, windows] = await readBatch<[PayrollRow[], WindowRow[]]>([
    db()
      .select()
      .from(hrPayroll)
      .where(
        sql`${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.id} in(select value from json_each(${ids}))`
      ),
    db()
      .select()
      .from(hrPayrollWindow)
      .where(
        sql`${hrPayrollWindow.companyId}=${ctx.companyId} and ${hrPayrollWindow.id} in(select ${hrPayroll.windowId} from ${hrPayroll} where ${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.id} in(select value from json_each(${ids})))`
      ),
  ]);
  const config = (await getPayrollSettlement(
    ctx,
    { view: 'configuration' },
    true
  )) as PayrollSettlementConfiguration;
  const items = await Promise.all(
    list.items.map(async (i) => {
      const row = rows.find((r) => r.id === i.id);
      if (
        !row ||
        (raw.scope === 'management'
          ? row.version !== i.version
          : row.status !== i.status)
      )
        throw new HrError(CHANGED, 409);
      const { publicationCasVersionInternal: _internal, ...publicItem } =
        i as typeof i & { publicationCasVersionInternal?: number };
      return {
        ...publicItem,
        representation: 'payroll_windows_v2' as const,
        ...(raw.settlementRepresentation === 'adjustments_v3' ||
        raw.settlementRepresentation === 'published_financial_v4'
          ? {
              settlementRepresentation: raw.settlementRepresentation as
                | 'adjustments_v3'
                | 'published_financial_v4',
            }
          : {}),
        period: await descriptor(
          ctx,
          row,
          windows.find((w) => w.id === row.windowId),
          config.timezone
        ),
      };
    })
  );
  const visible: Array<{ id: string; version: number; status: string }> =
    await db()
      .select({
        id: hrPayroll.id,
        version: hrPayroll.version,
        status: hrPayroll.status,
      })
      .from(hrPayroll)
      .where(
        and(
          sql`${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.id} in(select value from json_each(${ids}))`,
          raw.scope === 'mine' ? employeePayrollCondition(ctx) : undefined
        )
      );
  if (
    visible.length !== items.length ||
    visible.some(
      (r) =>
        !items.some(
          (i) =>
            i.id === r.id &&
            (raw.scope === 'management'
              ? i.version === r.version
              : i.status === r.status)
        )
    )
  )
    throw new HrError(CHANGED, 409);
  await current(ctx);
  if (raw.scope === 'mine') {
    if (
      items.some(
        (item) => !item.publicationId || item.publicationVersion === null
      )
    )
      throw new HrError(CHANGED, 409);
    const expected = JSON.stringify(
      items.map((item) => ({
        payrollId: item.id,
        publicationId: item.publicationId,
        revision: item.version,
        contentVersion: item.publicationVersion,
        casVersion: (
          list.items.find((x) => x.id === item.id) as
            | ((typeof list.items)[number] & {
                publicationCasVersionInternal?: number;
              })
            | undefined
        )?.publicationCasVersionInternal,
      }))
    );
    const matching: Array<{ id: string }> = await db()
      .select({ id: hrPayrollPublication.id })
      .from(hrPayrollPublication)
      .innerJoin(
        hrPayroll,
        and(
          eq(hrPayroll.id, hrPayrollPublication.payrollId),
          eq(hrPayroll.companyId, ctx.companyId),
          employeePayrollCondition(ctx)
        )
      )
      .where(
        and(
          eq(hrPayrollPublication.companyId, ctx.companyId),
          eq(hrPayrollPublication.personId, ctx.personId!),
          eq(hrPayrollPublication.status, 'published'),
          finalEmployeeAuthorization(ctx),
          sql`exists(select 1 from json_each(${expected}) r where json_extract(r.value,'$.payrollId')=${hrPayrollPublication.payrollId} and json_extract(r.value,'$.publicationId')=${hrPayrollPublication.id} and json_extract(r.value,'$.revision')=${hrPayrollPublication.revision} and json_extract(r.value,'$.contentVersion')=${hrPayrollPublication.contentVersion} and json_extract(r.value,'$.casVersion')=${hrPayrollPublication.version})`
        )
      );
    if (matching.length !== items.length) throw new HrError(CHANGED, 409);
  }
  if (raw.scope !== 'mine')
    await requireV3Collection(
      ctx,
      and(
        eq(hrPayroll.companyId, ctx.companyId),
        sql`${hrPayroll.id} in(select value from json_each(${ids}))`,
        raw.scope === 'mine' ? employeePayrollCondition(ctx) : undefined
      )!,
      raw.settlementRepresentation
    );
  return {
    ...list,
    items,
    ...(raw.coverageMonth
      ? { coverageFilterSemantics: 'candidates_v1' as const }
      : {}),
    ...(raw.legacyReview === 'approved_v1'
      ? { legacyReview: 'approved_v1' as const }
      : {}),
  };
}
async function windowSection(ctx: HrContext, raw: Record<string, unknown>) {
  const { payroll, management } = await requirePayrollRead(
      ctx,
      raw.id,
      raw.scope
    ),
    { page, pageSize } = paging.parse(raw);
  requireEmployeeFinancialV4(raw.scope, raw.settlementRepresentation);
  if (
    raw.calculationId &&
    !management &&
    raw.calculationId !== payroll.currentCalculationId
  )
    throw new HrError('Payroll calculation not found.', 404);
  if (management)
    await requireV3Payroll(ctx, payroll, raw.settlementRepresentation);
  const { sectionReadStamp, assertSectionStillReadable } =
    await bindPayrollSection(ctx, raw, payroll, management);
  await requireWindowAllocationCoverage(ctx, payroll);
  let items: unknown[], total: number;
  if (raw.view === 'roundingAllocations') {
    const where = and(
      eq(hrPayrollComponentAllocation.companyId, ctx.companyId),
      eq(hrPayrollComponentAllocation.payrollId, payroll.id),
      raw.calculationId
        ? eq(
            hrPayrollComponentAllocation.calculationId,
            String(raw.calculationId)
          )
        : undefined
    )!;
    const [rows, counts] = await readBatch<
      [
        Array<typeof hrPayrollComponentAllocation.$inferSelect>,
        Array<{ n: number }>,
      ]
    >([
      db()
        .select()
        .from(hrPayrollComponentAllocation)
        .where(where)
        .orderBy(
          desc(hrPayrollComponentAllocation.createdAt),
          hrPayrollComponentAllocation.id
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(hrPayrollComponentAllocation)
        .where(where),
    ]);
    const checked = await validateAllocationRows(ctx, payroll, rows);
    items = rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      payrollId: r.payrollId,
      lineId: r.lineId,
      createdAt: r.createdAt,
      reversesId: r.reversesId,
      rounding: management
        ? checked.get(r.id)!
        : employeeRounding(checked.get(r.id)!),
    }));
    total = Number(counts[0]?.n ?? 0);
  } else {
    const where = and(
      eq(hrPayrollCalculation.companyId, ctx.companyId),
      eq(hrPayrollCalculation.payrollId, payroll.id),
      eq(
        hrPayrollCalculation.id,
        String(raw.calculationId ?? payroll.currentCalculationId ?? '')
      )
    )!;
    const relation = sql`${hrPayrollCalculation},json_each(${hrPayrollCalculation.resultJson},'$.deferredAllowances') j`;
    const [rows, counts] = await readBatch<
      [Array<{ value: string }>, Array<{ n: number }>]
    >([
      db()
        .select({ value: sql<string>`j.value` })
        .from(relation)
        .where(where)
        .orderBy(sql`cast(j.key as integer)`)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(relation)
        .where(where),
    ]);
    const values = rows.map(
      (r) => JSON.parse(r.value) as PayrollWindowDeferredAllowance
    );
    const readable: Array<{ id: string }> = await db()
      .select({ id: hrWorkQuantityStatement.id })
      .from(hrWorkQuantityStatement)
      .where(
        and(
          statementReadCondition(ctx),
          sql`${hrWorkQuantityStatement.id} in(select value from json_each(${JSON.stringify(values.map((v) => v.statementId))}))`
        )
      );
    items = values.map((v) => ({
      ...v,
      canOpenRecord: readable.some((r) => r.id === v.statementId),
    }));
    total = Number(counts[0]?.n ?? 0);
  }
  await assertSectionStillReadable();
  return {
    items,
    total,
    page,
    pageSize,
    ...(sectionReadStamp ? { sectionReadStamp } : {}),
  };
}
export async function getPayrollWindows(
  ctx: HrContext,
  input: URLSearchParams | Record<string, unknown>,
  sessionId?: string
): Promise<unknown> {
  const raw =
    input instanceof URLSearchParams ? Object.fromEntries(input) : input;
  await current(ctx);
  requireSettlementRepresentation(raw.settlementRepresentation);
  if (raw.view === 'comparison') return payrollComparison(ctx, raw);
  if (raw.view === 'configuration') {
    const original = (await getPayrollSettlement(
      ctx,
      raw,
      true
    )) as PayrollSettlementConfiguration;
    return {
      ...original,
      representation: 'payroll_windows_v2',
      ...(raw.settlementRepresentation === 'adjustments_v3'
        ? { settlementRepresentation: 'adjustments_v3' as const }
        : {}),
      supportedKinds: ['regular'],
      allowancePosting: ['month_end'],
      limits: {
        ...original.limits,
        maxNaturalMonths: 3,
        maxMonthlyComponentCents: PAYROLL_MONTH_COMPONENT_MAX_CENTS,
      },
    };
  }
  if (raw.view === 'payrolls') return windowList(ctx, raw);
  if (raw.view === 'payroll') return windowDetail(ctx, raw);
  if (raw.view === 'roundingAllocations' || raw.view === 'deferredAllowances') {
    const result = await windowSection(ctx, raw);
    return raw.scope === 'mine'
      ? { ...result, settlementRepresentation: 'published_financial_v4' }
      : result;
  }
  const result = await getPayrollSettlement(ctx, raw, true, sessionId);
  if (
    raw.scope === 'mine' &&
    [
      'lines',
      'sources',
      'timeProvenances',
      'timeSlices',
      'historicalAllocations',
    ].includes(String(raw.view))
  )
    return {
      ...(result as object),
      settlementRepresentation: 'published_financial_v4',
    };
  return result;
}
