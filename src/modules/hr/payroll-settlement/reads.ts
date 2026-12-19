import { and, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrAdvance } from '@/config/db/hr-operations-schema';
import { hrPayrollPublication } from '@/config/db/hr-payroll-settlement-schema';
import { hrWorkQuantityStatement } from '@/config/db/hr-work-quantity-schema';
import type { PayrollSettlementConfiguration } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

import { claimAuthority } from '../claims/authority';
import { ClaimService } from '../claims/service';
import { fullAdvanceCashIsProven } from '../operations/advance-cash-guard';
import { assertAdvanceCashRepresentation } from '../operations/advance-cash-representation';
import { today } from '../operations/shared';
import { readBatch } from '../read-batch';
import { requirePayrollRead } from './access';
import { batchCandidates } from './batch-candidates';
import {
  capturePayrollClaimSetting,
  readPayrollClaimSetting,
} from './claim-tenant-setting';
import { receipt } from './persistence';
import { listPolicies, readPolicy } from './policies';
import { listPayrolls, readPayroll } from './read-payrolls';
import { readPayrollSection } from './read-sections';
import {
  canReadManagement,
  current,
  date,
  dates,
  HrError,
  id,
  limits,
  manager,
  paging,
  period,
  personRow,
} from './shared';

export async function getPayrollSettlement(
  ctx: HrContext,
  input: URLSearchParams | Record<string, unknown>,
  windowV2 = false,
  sessionId?: string
): Promise<unknown> {
  const raw =
    input instanceof URLSearchParams ? Object.fromEntries(input) : input;
  await current(ctx);
  if (raw.view === 'claimSetting') return readPayrollClaimSetting(ctx);
  if (raw.view === 'batchCandidates')
    return batchCandidates(ctx, raw, sessionId);
  if (raw.view === 'configuration') {
    const [company] = await db()
      .select()
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId));
    if (!company) throw new HrError('Company not found.', 404);
    const claimEnabled =
      process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED === 'true' &&
      (await capturePayrollClaimSetting(ctx.companyId)).enabled;
    const read = canReadManagement(ctx),
      write = ctx.permissions.includes('payroll.write');
    const result: PayrollSettlementConfiguration = {
      canViewProjectTimeReadiness:
        read &&
        ctx.permissions.includes('time.read') &&
        ctx.permissions.includes('organization.manage'),
      canTranslateManualLabels: windowV2,
      personId: ctx.personId ?? null,
      timezone: company.timezone,
      currency: 'SGD',
      canReadMine:
        !!ctx.personId &&
        ctx.permissions.includes('self.read') &&
        ctx.selfPayslipEnabled !== false,
      canReadManagement: read,
      canManagePolicies: write,
      canCreate: write,
      canApprove: ctx.permissions.includes('payroll.approve'),
      canPublish: write,
      canRecordPayment: ctx.permissions.includes('payment.write'),
      canSelectExpenseClaims:
        claimEnabled &&
        ctx.role === 'finance' &&
        ctx.permissions.includes('finance.read') &&
        ctx.permissions.includes('payment.write') &&
        ctx.permissions.includes('payroll.write'),
      limits,
    };
    await current(ctx);
    return result;
  }
  if (raw.view === 'claimCandidates') {
    await manager(ctx, 'payroll.write');
    if (
      windowV2 ||
      process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED !== 'true' ||
      ctx.role !== 'finance' ||
      !ctx.permissions.includes('finance.read') ||
      !ctx.permissions.includes('payment.write')
    )
      throw new HrError('Payroll reimbursement sources are not enabled.', 403);
    if (!(await capturePayrollClaimSetting(ctx.companyId)).enabled)
      throw new HrError('Payroll reimbursement sources are not enabled.', 403);
    return new ClaimService(claimAuthority(ctx)).payrollCandidates(
      { companyId: ctx.companyId, userId: ctx.userId },
      {
        personId: raw.personId,
        locale: raw.locale,
        page: raw.page,
        pageSize: raw.pageSize,
      }
    );
  }
  if (raw.view === 'receipt') return receipt(ctx, raw.requestKey);
  if (raw.view === 'payrolls') return listPayrolls(ctx, raw, windowV2);
  if (raw.view === 'payroll') return readPayroll(ctx, raw, windowV2);
  if (
    [
      'lines',
      'sources',
      'timeProvenances',
      'timeSlices',
      'allocations',
      'historicalAllocations',
      'payments',
      'calculations',
    ].includes(String(raw.view))
  )
    return readPayrollSection(ctx, raw, windowV2);
  if (raw.view === 'publication') {
    const [p] = await db()
      .select()
      .from(hrPayrollPublication)
      .where(
        and(
          eq(hrPayrollPublication.companyId, ctx.companyId),
          eq(hrPayrollPublication.id, id.parse(raw.id))
        )
      );
    if (!p) throw new HrError('Payroll publication not found.', 404);
    const d = await readPayroll(
      ctx,
      {
        id: p.payrollId,
        scope: raw.scope,
        settlementRepresentation: raw.settlementRepresentation,
      },
      windowV2
    );
    if (d.publication?.id !== p.id) {
      if (raw.scope !== 'management')
        throw new HrError('Payroll publication not found.', 404);
      const { publicationDto } = await import('./read-model');
      const { payroll } = await requirePayrollRead(
        ctx,
        p.payrollId,
        'management'
      );
      return publicationDto(ctx, payroll, p, undefined, true);
    }
    return d.publication;
  }
  if (raw.view === 'policy') return readPolicy(ctx, raw);
  if (raw.view === 'policies') return listPolicies(ctx, raw);
  await manager(ctx, 'finance.read');
  const { page, pageSize } = paging.parse(raw);
  if (raw.view === 'people') {
    const search = typeof raw.search === 'string' ? raw.search.trim() : '';
    if (Buffer.byteLength(search, 'utf8') > 200)
      throw new HrError('Payroll search is too long.');
    const where = and(
      eq(hrPerson.companyId, ctx.companyId),
      raw.id ? eq(hrPerson.id, id.parse(raw.id)) : undefined,
      search
        ? sql`instr(lower(${hrPerson.fullName}||' '||${hrPerson.personnelCode}),lower(${search}))>0`
        : undefined
    )!;
    const [rows, counts] = await readBatch<
      [Array<typeof hrPerson.$inferSelect>, Array<{ n: number }>]
    >([
      db()
        .select()
        .from(hrPerson)
        .where(where)
        .orderBy(hrPerson.fullName, hrPerson.id)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(hrPerson)
        .where(where),
    ]);
    await current(ctx);
    return {
      items: rows.map((p) => ({
        id: p.id,
        name: p.fullName,
        personCode: p.personnelCode,
        status: p.status,
      })),
      total: Number(counts[0]?.n ?? 0),
      page,
      pageSize,
    };
  }
  if (raw.view === 'advanceCandidates') {
    assertAdvanceCashRepresentation(raw.advanceCashRepresentation, false);
    const person = await personRow(ctx, raw.personId),
      { payroll } = await requirePayrollRead(ctx, raw.payrollId, 'management');
    if (payroll.personId !== person.id)
      throw new HrError('Payroll record not found.', 404);
    // Do not silently omit staged instalments from a legacy candidate list.
    const [staged] = await db()
      .select({ id: hrAdvance.id })
      .from(hrAdvance)
      .where(
        and(
          eq(hrAdvance.companyId, ctx.companyId),
          eq(hrAdvance.personId, person.id),
          inArray(hrAdvance.status, [
            'installment_pending',
            'installment_complete',
            'installment_reversed',
          ])
        )
      )
      .limit(1);
    if (staged) {
      await current(ctx);
      throw new HrError('Advance cash evidence requires a newer client.', 409);
    }
    const where = and(
      eq(hrAdvance.companyId, ctx.companyId),
      eq(hrAdvance.personId, person.id),
      eq(hrAdvance.status, 'disbursed'),
      sql`${hrAdvance.amountCents}>${hrAdvance.allocatedCents}+${hrAdvance.refundedCents}`
    )!;
    const [rows, counts] = await readBatch<
      [
        Array<typeof hrAdvance.$inferSelect & { cashVerified: number }>,
        Array<{ n: number }>,
      ]
    >([
      db()
        .select({
          ...getTableColumns(hrAdvance),
          cashVerified: sql<number>`case when ${fullAdvanceCashIsProven(today())} then 1 else 0 end`,
        })
        .from(hrAdvance)
        .where(where)
        .orderBy(hrAdvance.occurredOn, hrAdvance.id)
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(hrAdvance)
        .where(where),
    ]);
    await current(ctx);
    assertAdvanceCashRepresentation(
      raw.advanceCashRepresentation,
      rows.some((r) => Number(r.cashVerified) !== 1)
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        version: r.version,
        requestedOn: r.occurredOn,
        amountCents: r.amountCents,
        allocatedCents: r.allocatedCents,
        availableCents:
          Number(r.cashVerified) === 1
            ? r.amountCents - r.allocatedCents - r.refundedCents
            : null,
        ...(raw.advanceCashRepresentation === 'verified_v1'
          ? {
              cashEvidenceStatus:
                Number(r.cashVerified) === 1
                  ? ('verified' as const)
                  : ('review_required' as const),
            }
          : {}),
        canSelect:
          Number(r.cashVerified) === 1 &&
          payroll.status === 'draft' &&
          ctx.permissions.includes('payroll.write'),
      })),
      total: Number(counts[0]?.n ?? 0),
      page,
      pageSize,
    };
  }
  if (raw.view === 'quantityCandidates') {
    const person = await personRow(ctx, raw.personId),
      bounds = windowV2
        ? { startOn: date.parse(raw.startOn), endOn: date.parse(raw.endOn) }
        : period(raw.period, 'UTC');
    if (dates(bounds.startOn, bounds.endOn).length > 31)
      throw new HrError('Invalid payroll date range.');
    const where = and(
      eq(hrWorkQuantityStatement.companyId, ctx.companyId),
      eq(hrWorkQuantityStatement.personId, person.id),
      eq(hrWorkQuantityStatement.status, 'confirmed'),
      sql`${hrWorkQuantityStatement.startOn}<=${bounds.endOn} and ${hrWorkQuantityStatement.endOn}>=date(${bounds.startOn},'-1 day')`
    )!;
    const [rows, counts] = await readBatch<
      [Array<typeof hrWorkQuantityStatement.$inferSelect>, Array<{ n: number }>]
    >([
      db()
        .select()
        .from(hrWorkQuantityStatement)
        .where(where)
        .orderBy(
          desc(hrWorkQuantityStatement.confirmedAt),
          hrWorkQuantityStatement.id
        )
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db()
        .select({ n: sql<number>`count(*)` })
        .from(hrWorkQuantityStatement)
        .where(where),
    ]);
    await current(ctx);
    return {
      items: rows.map((r) => {
        const p = JSON.parse(r.resultJson);
        return {
          id: r.id,
          version: r.version,
          personId: r.personId,
          startOn: r.startOn,
          endOn: r.endOn,
          confirmedAt: r.confirmedAt,
          adjustmentCount: p.adjustments.length,
          allowanceCount: p.allowances.length,
          canSelect: true,
          unavailableCodes: [],
          canOpenRecord: ctx.permissions.includes('attendance.manage'),
        };
      }),
      total: Number(counts[0]?.n ?? 0),
      page,
      pageSize,
    };
  }
  throw new HrError('Unknown payroll settlement view.');
}
