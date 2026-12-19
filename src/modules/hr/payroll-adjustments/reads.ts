import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrPerson } from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentAcknowledgement,
  hrPayrollAdjustmentPublication,
  hrPayrollCashReturn,
} from '@/config/db/hr-payroll-adjustment-schema';
import type {
  PayrollAdjustmentConfiguration,
  PayrollAdjustmentDetail,
  PayrollAdjustmentLine,
  PayrollAdjustmentPublication,
  PayrollAdjustmentSummary,
} from '@/config/hr/payroll-adjustments';
import type { HrContext } from '@/config/hr/types';

import { safePayrollSources } from '../payroll-settlement/read-sections';
import { pageOf } from '../payroll-settlement/sources';
import {
  canDiscloseSettlement,
  canReadOriginal,
  caseReadCondition,
  requireCaseRead,
} from './access';
import {
  captureSettlement,
  findLineage,
  settlementDto,
  unavailableSettlement,
} from './financial';
import { loadOriginal } from './original';
import { receipt } from './persistence';
import { originalDto, prepareAdjustment, valuationLines } from './preview';
import {
  caseCalculation,
  CHANGED_ADJUSTMENT,
  current,
  hash,
  HrError,
  id,
  manager,
  month,
  paging,
} from './shared';

type Case = typeof hrPayrollAdjustment.$inferSelect;
type Publication = typeof hrPayrollAdjustmentPublication.$inferSelect;
type Ack = typeof hrPayrollAdjustmentAcknowledgement.$inferSelect;
function publicationDto(
  ctx: HrContext,
  p: Publication,
  acks: Ack[],
  management: boolean
): PayrollAdjustmentPublication {
  const a = acks.find(
    (a) => a.publicationId === p.id && a.personId === p.personId
  );
  return {
    id: p.id,
    version: p.version,
    revision: p.revision,
    contentVersion: p.contentVersion,
    status: p.status as 'published' | 'withdrawn',
    publishedAt: p.publishedAt,
    withdrawnAt: p.withdrawnAt,
    acknowledgement: a
      ? { id: a.id, acknowledgedAt: a.acknowledgedAt, meaning: 'read_only' }
      : null,
    canAcknowledge:
      !management &&
      ctx.personId === p.personId &&
      p.status === 'published' &&
      !a,
    canWithdraw:
      management &&
      ctx.permissions.includes('payroll.write') &&
      p.status === 'published',
  };
}
async function publications(ctx: HrContext, c: Case, management: boolean) {
  const rows: Publication[] = await db()
    .select()
    .from(hrPayrollAdjustmentPublication)
    .where(
      and(
        eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
        eq(hrPayrollAdjustmentPublication.caseId, c.id),
        management
          ? undefined
          : eq(hrPayrollAdjustmentPublication.status, 'published')
      )
    )
    .orderBy(desc(hrPayrollAdjustmentPublication.revision));
  const acks: Ack[] = await db()
    .select()
    .from(hrPayrollAdjustmentAcknowledgement)
    .where(
      and(
        eq(hrPayrollAdjustmentAcknowledgement.companyId, ctx.companyId),
        eq(hrPayrollAdjustmentAcknowledgement.caseId, c.id),
        eq(hrPayrollAdjustmentAcknowledgement.personId, c.personId)
      )
    );
  return rows.map((p) => publicationDto(ctx, p, acks, management));
}
async function summary(
  ctx: HrContext,
  c: Case,
  management: boolean
): Promise<{
  summary: PayrollAdjustmentSummary;
  saved: any;
  calculation: Awaited<ReturnType<typeof caseCalculation>>;
}> {
  const calculation = await caseCalculation(ctx, c),
    saved = calculation.saved,
    pubs = await publications(ctx, c, management);
  return {
    calculation,
    saved,
    summary: {
      representation: 'payroll_adjustments_v3',
      id: c.id,
      version: c.version,
      kind: 'revaluation',
      status: c.status as PayrollAdjustmentSummary['status'],
      person: saved.original.person,
      startOn: saved.original.period.startOn,
      endOn: saved.original.period.endOn,
      timezone: saved.original.period.timezone,
      postingMonth: c.postingMonth,
      scheduledPayOn: c.scheduledPayOn,
      effect: saved.effect,
      createdAt: c.createdAt,
      approvedAt: c.approvedAt,
      publication:
        pubs.find((p) => p.status === 'published') ??
        (management ? (pubs[0] ?? null) : null),
    },
  };
}
async function readCase(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<PayrollAdjustmentDetail> {
  const { c, management } = await requireCaseRead(ctx, raw.id, raw.scope),
    s = await summary(ctx, c, management),
    lineage = await findLineage(ctx, c.originalPayrollId);
  let settlement = unavailableSettlement(),
    payablePayroll: PayrollAdjustmentDetail['payablePayroll'] = null,
    blockerCodes: string[] = [];
  if (
    management &&
    lineage &&
    (await canDiscloseSettlement(
      ctx,
      lineage.id,
      c.originalPayrollId,
      management
    ))
  ) {
    const capture = await captureSettlement(ctx, lineage);
    if (
      await canDiscloseSettlement(
        ctx,
        lineage.id,
        c.originalPayrollId,
        management
      )
    )
      settlement = settlementDto(capture, ctx);
    if (!management) settlement.canRecordReturn = false;
    const o = capture.obligations.find((o) => o.caseId === c.id),
      p = o ? capture.payrolls.find((p) => p.id === o.payrollId) : null;
    if (management && p && o)
      payablePayroll = {
        id: p.id,
        version: p.version,
        availableToPayCents: o.balanceCents - p.bankReservedCents,
        bankReservedCents: p.bankReservedCents,
      };
  }
  let fresh = true;
  if (management && c.status === 'draft') {
    try {
      const prepared = await prepareAdjustment(
        ctx,
        JSON.parse(s.calculation.inputJson)
      );
      fresh = prepared.sourceFingerprint === s.calculation.sourceFingerprint;
      settlement = prepared.all.original.currentSettlement;
      blockerCodes = [
        ...prepared.all.blockerCodes,
        ...(!fresh ? ['payroll_adjustment_stale'] : []),
      ];
    } catch (e) {
      if (e instanceof HrError && e.status === 403) throw e;
      fresh = false;
      blockerCodes = ['payroll_adjustment_stale'];
    }
  }
  const result: PayrollAdjustmentDetail = {
    ...s.summary,
    originalPayroll: (await canReadOriginal(
      ctx,
      c.originalPayrollId,
      management
    ))
      ? { id: c.originalPayrollId, canOpenRecord: true }
      : null,
    calculationId: s.calculation.id,
    calculationRevision: s.calculation.revision,
    sourceFingerprint: management ? s.calculation.sourceFingerprint : '',
    intentFingerprint: management ? s.calculation.intentFingerprint : '',
    intent: management ? JSON.parse(s.calculation.inputJson) : null,
    employeeNote: s.saved.intent.employeeNote,
    managementReason: management ? s.saved.intent.managementReason : null,
    lineCount: s.saved.lines.length,
    sourceCount: s.saved.sources.length,
    currentSettlement: settlement,
    payablePayroll,
    canRefresh:
      management &&
      c.status === 'draft' &&
      ctx.permissions.includes('payroll.write'),
    canApprove:
      management &&
      c.status === 'draft' &&
      fresh &&
      !blockerCodes.length &&
      ctx.permissions.includes('payroll.approve') &&
      c.createdBy !== ctx.userId &&
      s.calculation.createdBy !== ctx.userId &&
      c.personId !== ctx.personId,
    canCancel:
      management &&
      c.status === 'draft' &&
      ctx.permissions.includes('payroll.write'),
    canPublish:
      management &&
      c.status === 'approved' &&
      ctx.permissions.includes('payroll.write') &&
      !s.summary.publication?.status.includes('published'),
    blockerCodes: management ? blockerCodes : [],
  };
  await recheckCase(ctx, c, raw.scope);
  if (!(await canReadOriginal(ctx, c.originalPayrollId, management)))
    result.originalPayroll = null;
  await current(ctx);
  return result;
}
export async function getPayrollAdjustments(
  ctx: HrContext,
  raw: Record<string, unknown>
): Promise<unknown> {
  await current(ctx);
  const view = String(raw.view ?? 'configuration');
  if (view === 'receipt') return receipt(ctx, raw.idempotencyKey);
  if (view === 'configuration') {
    const result: PayrollAdjustmentConfiguration = {
      representation: 'payroll_adjustments_v3',
      supportedKinds: ['revaluation'],
      canReadManagement: ctx.permissions.includes('finance.read'),
      canCreate: ctx.permissions.includes('payroll.write'),
      canApprove: ctx.permissions.includes('payroll.approve'),
      canRecordReturn: ctx.permissions.includes('payment.write'),
      canReadMine:
        !!ctx.personId &&
        ctx.permissions.includes('self.read') &&
        ctx.selfPayslipEnabled !== false,
      limits: {
        maxLines: 250,
        maxSources: 1000,
        maxPageSize: 50,
        maxAmountCents: 100000000,
        maxRateChanges: 250,
      },
    };
    return result;
  }
  if (view === 'original' || view === 'originalLines') {
    await manager(ctx, 'finance.read');
    const o = await loadOriginal(ctx, raw.id),
      s = o.lineage ? await captureSettlement(ctx, o.lineage) : null;
    if (view === 'original') {
      await manager(ctx, 'finance.read');
      return originalDto(o, s, ctx);
    }
    const p = paging.parse(raw);
    let lines = valuationLines({ ...o, currentAtoms: o.atoms }, o.atoms);
    if (raw.originalLineId)
      lines = lines.filter(
        (l) => l.originalLineId === id.parse(raw.originalLineId)
      );
    await manager(ctx, 'finance.read');
    return pageOf(lines, p.page, p.pageSize);
  }
  if (view === 'originals') {
    await manager(ctx, 'finance.read');
    const p = paging.parse(raw),
      search = z.string().max(100).optional().parse(raw.search),
      where = and(
        eq(hrPayroll.companyId, ctx.companyId),
        eq(hrPayroll.mode, 'source'),
        eq(hrPayroll.status, 'approved'),
        sql`${hrPayroll.adjustmentCaseId} is null`,
        raw.personId
          ? eq(hrPayroll.personId, id.parse(raw.personId))
          : undefined,
        search
          ? sql`(${hrPerson.fullName} like ${`%${search}%`} or ${hrPayroll.period} like ${`%${search}%`})`
          : undefined
      )!;
    const rows = await db()
      .select({ id: hrPayroll.id })
      .from(hrPayroll)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrPayroll.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(where)
      .orderBy(desc(hrPayroll.createdAt), hrPayroll.id)
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize);
    const [count] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayroll)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrPayroll.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(where);
    const items = [];
    for (const r of rows) {
      const o = await loadOriginal(ctx, r.id),
        s = o.lineage ? await captureSettlement(ctx, o.lineage) : null;
      items.push(originalDto(o, s, ctx));
    }
    await manager(ctx, 'finance.read');
    return { items, total: Number(count?.n ?? 0), ...p };
  }
  if (view === 'cases') {
    const p = paging.parse(raw),
      where = and(
        caseReadCondition(ctx, raw.scope),
        raw.personId
          ? eq(hrPayrollAdjustment.personId, id.parse(raw.personId))
          : undefined,
        raw.originalPayrollId
          ? eq(
              hrPayrollAdjustment.originalPayrollId,
              id.parse(raw.originalPayrollId)
            )
          : undefined,
        raw.postingMonth
          ? eq(hrPayrollAdjustment.postingMonth, month.parse(raw.postingMonth))
          : undefined,
        raw.status
          ? eq(
              hrPayrollAdjustment.status,
              z.enum(['draft', 'approved', 'cancelled']).parse(raw.status)
            )
          : undefined
      )!;
    const rows: Case[] = await db()
      .select()
      .from(hrPayrollAdjustment)
      .where(where)
      .orderBy(desc(hrPayrollAdjustment.createdAt), hrPayrollAdjustment.id)
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize);
    const [count] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayrollAdjustment)
      .where(where);
    const items = [];
    for (const c of rows)
      items.push((await summary(ctx, c, raw.scope === 'management')).summary);
    const finalRows = await db()
      .select()
      .from(hrPayrollAdjustment)
      .where(where)
      .orderBy(desc(hrPayrollAdjustment.createdAt), hrPayrollAdjustment.id)
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize);
    const [finalCount] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayrollAdjustment)
      .where(where);
    if (
      hash(finalRows) !== hash(rows) ||
      Number(finalCount?.n ?? 0) !== Number(count?.n ?? 0)
    )
      throw new HrError(CHANGED_ADJUSTMENT, 409);
    for (const c of rows) await recheckCase(ctx, c, raw.scope);
    await current(ctx);
    return { items, total: Number(count?.n ?? 0), ...p };
  }
  if (view === 'case') return readCase(ctx, raw);
  const { c, management } = await requireCaseRead(ctx, raw.id, raw.scope),
    p = paging.parse(raw);
  if (view === 'publications') {
    const result = pageOf(
      await publications(ctx, c, management),
      p.page,
      p.pageSize
    );
    await recheckCase(ctx, c, raw.scope);
    return result;
  }
  if (view === 'cashReturns') {
    if (!management) throw new HrError('Permission denied', 403);
    if (!c.lineageId) {
      await recheckCase(ctx, c, raw.scope);
      return { items: [], total: 0, ...p };
    }
    const where = and(
      eq(hrPayrollCashReturn.companyId, ctx.companyId),
      eq(hrPayrollCashReturn.lineageId, c.lineageId)
    )!;
    const rows: Array<typeof hrPayrollCashReturn.$inferSelect> = await db()
      .select()
      .from(hrPayrollCashReturn)
      .where(where)
      .orderBy(desc(hrPayrollCashReturn.createdAt), hrPayrollCashReturn.id)
      .limit(p.pageSize)
      .offset((p.page - 1) * p.pageSize);
    const [count] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayrollCashReturn)
      .where(where);
    const lineage = await findLineage(ctx, c.originalPayrollId);
    if (!lineage) throw new HrError(CHANGED_ADJUSTMENT, 409);
    const settlement = await captureSettlement(ctx, lineage);
    await recheckCase(ctx, c, raw.scope);
    return {
      items: rows.map((r) => ({
        id: r.id,
        version: r.version,
        caseId: r.caseId,
        kind: r.kind,
        amountCents: r.amountCents,
        occurredOn: r.occurredOn,
        method: r.method,
        reference: r.reference,
        reason: r.reason,
        status: r.status,
        reversesId: r.reversesId,
        canReverse:
          settlement.point.bankReservedCents === 0 &&
          ctx.permissions.includes('payment.write') &&
          r.kind === 'cash_return' &&
          r.status === 'posted',
      })),
      total: Number(count?.n ?? 0),
      ...p,
    };
  }
  const calculation = await caseCalculation(ctx, c);
  if (
    raw.calculationId !== undefined &&
    id.parse(raw.calculationId) !== calculation.id
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const saved = calculation.saved;
  if (view === 'lines') {
    const result = pageOf(
      (saved.lines as PayrollAdjustmentLine[]).map((l) => ({
        ...l,
        beforeCents: management ? l.beforeCents : null,
        targetCents: management ? l.targetCents : null,
      })),
      p.page,
      p.pageSize
    );
    await recheckCase(ctx, c, raw.scope);
    return result;
  }
  if (view === 'sources') {
    const result = pageOf(saved.sources, p.page, p.pageSize);
    result.items = await safePayrollSources(ctx, result.items as any[]);
    await recheckCase(ctx, c, raw.scope);
    return result;
  }
  throw new HrError('Unknown payroll adjustment view.');
}

async function recheckCase(ctx: HrContext, c: Case, scope: unknown) {
  const currentCase = (await requireCaseRead(ctx, c.id, scope)).c;
  if (
    currentCase.version !== c.version ||
    currentCase.currentCalculationId !== c.currentCalculationId
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
}
