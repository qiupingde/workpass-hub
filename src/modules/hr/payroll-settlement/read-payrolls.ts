import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import { hrLeaveSourcePublication } from '@/config/db/hr-leave-source-publication-schema';
import {
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import { hrPayrollAdjustmentPublication } from '@/config/db/hr-payroll-adjustment-schema';
import {
  hrPayrollAcknowledgement,
  hrPayrollCalculation,
  hrPayrollPublication,
} from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type {
  PayrollSettlementDetail,
  PayrollSettlementFrozenIdentity,
  PayrollSettlementLeaveSnapshot,
} from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';
import { safePayrollIdentity } from '@/lib/hr-payroll-snapshot-display';

import {
  requireEmployeeFinancialV4,
  requireV3Collection,
  requireV3Payroll,
} from '../payroll-adjustments/compatibility';
import { findLineage } from '../payroll-adjustments/financial';
import { readPublishedFinancialSnapshot } from '../payroll-adjustments/public-financial';
import {
  requireV1Payroll,
  requireV1PayrollCollection,
} from '../payroll-windows/compatibility';
import { preparePayrollWindowSources } from '../payroll-windows/sources';
import { parseWindowIntent, sourceIntent } from '../payroll-windows/validation';
import { readBatch } from '../read-batch';
import { employeePayrollCondition, requirePayrollRead } from './access';
import { verifyFrozenPayrollClaims } from './claim-sources';
import { PayrollClaimDisabledError } from './claim-tenant-setting';
import { finalEmployeeAuthorization } from './publication-final';
import {
  currentPayment,
  payrollSnapshot,
  publicationDto,
  summaryDto,
  unavailableCurrentPayment,
  type AckRow,
  type PublicationRow,
} from './read-model';
import {
  canReadManagement,
  CHANGED,
  current,
  HrError,
  id,
  month,
  paging,
  type PayrollRow,
} from './shared';
import { preparePayrollSources, type SavedPayrollResult } from './sources';
import { parseIntent } from './validation';

export async function listPayrolls(
  ctx: HrContext,
  raw: Record<string, unknown>,
  windowV2 = false
) {
  await current(ctx);
  const { page, pageSize } = paging.parse(raw),
    management = raw.scope === 'management';
  if (raw.scope !== 'mine' && !management)
    throw new HrError('Choose a payroll read scope.');
  if (
    management
      ? !canReadManagement(ctx)
      : !ctx.personId ||
        !ctx.permissions.includes('self.read') ||
        ctx.selfPayslipEnabled === false
  )
    throw new HrError('Permission denied', 403);
  requireEmployeeFinancialV4(raw.scope, raw.settlementRepresentation);
  if (raw.legacyReview !== undefined && raw.legacyReview !== '') {
    if (!windowV2 || !management || raw.legacyReview !== 'approved_v1')
      throw new HrError('Unsupported historical payroll filter.', 400);
  }
  if (
    windowV2 &&
    raw.coverageMonth &&
    raw.coverageFilterSemantics !== 'candidates_v1'
  )
    throw Object.assign(
      new HrError('Payroll coverage filter requires a client update.', 409),
      { reasonCode: 'payroll_upgrade_required' }
    );
  const baseWhere = and(
    management
      ? eq(hrPayroll.companyId, ctx.companyId)
      : employeePayrollCondition(ctx),
    raw.personId ? eq(hrPayroll.personId, id.parse(raw.personId)) : undefined,
    raw.period ? eq(hrPayroll.period, month.parse(raw.period)) : undefined,
    windowV2 && raw.postingMonth
      ? eq(hrPayroll.period, month.parse(raw.postingMonth))
      : undefined,
    windowV2 && raw.coverageMonth
      ? sql`(${hrPayroll.windowId} is null or not exists(select 1 from ${hrPayrollWindow} w where w.id=${hrPayroll.windowId} and w.company_id=${ctx.companyId} and w.person_id=${hrPayroll.personId} and w.posting_month=${hrPayroll.period}) or exists(select 1 from ${hrPayrollWindow} w where w.id=${hrPayroll.windowId} and w.company_id=${ctx.companyId} and w.person_id=${hrPayroll.personId} and w.posting_month=${hrPayroll.period} and substr(w.start_on,1,7)<=${month.parse(raw.coverageMonth)} and substr(w.end_on,1,7)>=${month.parse(raw.coverageMonth)}))`
      : undefined,
    raw.status
      ? eq(
          hrPayroll.status,
          z.enum(['draft', 'approved', 'void']).parse(raw.status)
        )
      : undefined,
    raw.legacyReview === 'approved_v1'
      ? and(
          eq(hrPayroll.mode, 'legacy_manual'),
          eq(hrPayroll.status, 'approved'),
          sql`${hrPayroll.adjustmentCaseId} is null`
        )
      : undefined
  )!;
  const where = management
    ? baseWhere
    : and(baseWhere, eq(hrPayroll.mode, 'source'))!;
  const legacyCounts: Array<{ n: number }> = management
    ? []
    : await db()
        .select({ n: sql<number>`count(*)` })
        .from(hrPayroll)
        .where(and(baseWhere, eq(hrPayroll.mode, 'legacy_manual')));
  if (!windowV2) await requireV1PayrollCollection(ctx, where);
  if (management)
    await requireV3Collection(ctx, where, raw.settlementRepresentation);
  const [rows, counts] = await readBatch<
    [
      Array<{ payroll: PayrollRow; personName: string; personCode: string }>,
      Array<{ n: number }>,
    ]
  >([
    db()
      .select({
        payroll: hrPayroll,
        personName: hrPerson.fullName,
        personCode: hrPerson.personnelCode,
      })
      .from(hrPayroll)
      .innerJoin(
        hrPerson,
        and(
          eq(hrPerson.id, hrPayroll.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      )
      .where(where)
      .orderBy(desc(hrPayroll.createdAt), desc(hrPayroll.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayroll)
      .where(where),
  ]);
  const ids = JSON.stringify(rows.map((r) => r.payroll.id));
  const [publications, acks] = await readBatch<[PublicationRow[], AckRow[]]>([
    db()
      .select()
      .from(hrPayrollPublication)
      .where(
        sql`${hrPayrollPublication.companyId}=${ctx.companyId} and ${hrPayrollPublication.payrollId} in(select value from json_each(${ids})) and not exists(select 1 from ${hrPayrollPublication} newer where newer.company_id=${ctx.companyId} and newer.payroll_id=${hrPayrollPublication.payrollId} and newer.revision>${hrPayrollPublication.revision})`
      ),
    db()
      .select()
      .from(hrPayrollAcknowledgement)
      .where(
        sql`${hrPayrollAcknowledgement.companyId}=${ctx.companyId} and ${hrPayrollAcknowledgement.publicationId} in(select ${hrPayrollPublication.id} from ${hrPayrollPublication} where ${hrPayrollPublication.companyId}=${ctx.companyId} and ${hrPayrollPublication.payrollId} in(select value from json_each(${ids}))) ${management ? sql`` : sql`and ${hrPayrollAcknowledgement.userId}=${ctx.userId}`}`
      ),
  ]);
  const rowIds = rows.map((r) => r.payroll.id),
    versions = new Map(rows.map((r) => [r.payroll.id, r.payroll.version]));
  const [stillVisible, stillCount] = await readBatch<
    [
      Array<{
        id: string;
        version: number;
        status: string;
        snapshotJson: string | null;
        calculationId: string | null;
      }>,
      Array<{ n: number }>,
    ]
  >([
    db()
      .select({
        id: hrPayroll.id,
        version: hrPayroll.version,
        status: hrPayroll.status,
        snapshotJson: hrPayroll.snapshotJson,
        calculationId: hrPayroll.currentCalculationId,
      })
      .from(hrPayroll)
      .where(
        and(
          where,
          sql`${hrPayroll.id} in(select value from json_each(${JSON.stringify(rowIds)}))`
        )
      ),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayroll)
      .where(where),
  ]);
  if (
    stillVisible.length !== rows.length ||
    stillVisible.some((r) =>
      management
        ? versions.get(r.id) !== r.version
        : !rows.some(
            (x) =>
              x.payroll.id === r.id &&
              x.payroll.status === r.status &&
              x.payroll.snapshotJson === r.snapshotJson &&
              x.payroll.currentCalculationId === r.calculationId
          )
    ) ||
    Number(stillCount[0]?.n ?? 0) !== Number(counts[0]?.n ?? 0)
  )
    throw new HrError(CHANGED, 409);
  if (!management) {
    const [latestLegacyCount] = await db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayroll)
      .where(and(baseWhere, eq(hrPayroll.mode, 'legacy_manual')));
    if (Number(latestLegacyCount?.n ?? 0) !== Number(legacyCounts[0]?.n ?? 0))
      throw new HrError(CHANGED, 409);
  }
  await current(ctx);
  if (management)
    await requireV3Collection(ctx, where, raw.settlementRepresentation);
  if (!management) {
    for (const row of rows) {
      const expected = publications.find((p) => p.payrollId === row.payroll.id);
      if (!expected || expected.status !== 'published')
        throw new HrError(CHANGED, 409);
      const [valid] = await db()
        .select({ id: hrPayrollPublication.id })
        .from(hrPayrollPublication)
        .where(
          and(
            eq(hrPayrollPublication.companyId, ctx.companyId),
            eq(hrPayrollPublication.id, expected.id),
            eq(hrPayrollPublication.payrollId, row.payroll.id),
            eq(hrPayrollPublication.personId, ctx.personId!),
            eq(hrPayrollPublication.status, 'published'),
            eq(hrPayrollPublication.version, expected.version)
          )
        );
      if (!valid) throw new HrError(CHANGED, 409);
    }
  }
  return {
    items: rows.map(({ payroll, personName, personCode }) => {
      const p = publications.find((r) => r.payrollId === payroll.id);
      if (!management && (!p || p.status !== 'published'))
        throw new HrError(CHANGED, 409);
      const item = summaryDto(
        payroll,
        personName,
        p,
        acks.find((a) => a.publicationId === p?.id),
        management ? personCode : undefined
      );
      return !management
        ? {
            ...item,
            version: p!.revision,
            publicVersionBasis: 'payroll_publication_revision' as const,
            ...(windowV2 ? { publicationCasVersionInternal: p!.version } : {}),
          }
        : item;
    }),
    total: Number(counts[0]?.n ?? 0),
    page,
    pageSize,
    ...(!management
      ? {
          unsupportedLegacyCount: Number(legacyCounts[0]?.n ?? 0),
          settlementRepresentation: 'published_financial_v4' as const,
          publicVersionBasis: 'payroll_publication_revision' as const,
        }
      : {}),
  };
}
export async function readPayroll(
  ctx: HrContext,
  raw: Record<string, unknown>,
  windowV2 = false
): Promise<PayrollSettlementDetail> {
  const { payroll, management } = await requirePayrollRead(
    ctx,
    raw.id,
    raw.scope
  );
  if (raw.view === 'payroll')
    requireEmployeeFinancialV4(raw.scope, raw.settlementRepresentation);
  if (!windowV2) requireV1Payroll(payroll);
  if (management)
    await requireV3Payroll(ctx, payroll, raw.settlementRepresentation);
  const [
    people,
    publications,
    calculations,
    allocations,
    payments,
    replaced,
    companies,
  ] = await readBatch<
    [
      Array<typeof hrPerson.$inferSelect>,
      PublicationRow[],
      Array<typeof hrPayrollCalculation.$inferSelect>,
      Array<{ n: number }>,
      Array<{ n: number }>,
      Array<{ id: string }>,
      Array<{ timezone: string }>,
    ]
  >([
    db()
      .select()
      .from(hrPerson)
      .where(
        and(
          eq(hrPerson.id, payroll.personId),
          eq(hrPerson.companyId, ctx.companyId)
        )
      ),
    db()
      .select()
      .from(hrPayrollPublication)
      .where(
        and(
          eq(hrPayrollPublication.companyId, ctx.companyId),
          eq(hrPayrollPublication.payrollId, payroll.id)
        )
      )
      .orderBy(desc(hrPayrollPublication.revision))
      .limit(1),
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
      .from(hrAllocation)
      .where(
        and(
          eq(hrAllocation.companyId, ctx.companyId),
          eq(hrAllocation.payrollId, payroll.id)
        )
      ),
    db()
      .select({ n: sql<number>`count(*)` })
      .from(hrPayment)
      .where(
        and(
          eq(hrPayment.companyId, ctx.companyId),
          eq(hrPayment.payrollId, payroll.id)
        )
      ),
    db()
      .select({ id: hrPayroll.id })
      .from(hrPayroll)
      .where(
        and(
          eq(hrPayroll.companyId, ctx.companyId),
          eq(hrPayroll.replacesPayrollId, payroll.id)
        )
      )
      .limit(1),
    db()
      .select({ timezone: hrCompany.timezone })
      .from(hrCompany)
      .where(eq(hrCompany.id, ctx.companyId)),
  ]);
  const pub = publications[0],
    calc = calculations[0],
    saved = calc ? (JSON.parse(calc.resultJson) as SavedPayrollResult) : null;
  const ackRows: AckRow[] = pub
    ? await db()
        .select()
        .from(hrPayrollAcknowledgement)
        .where(
          and(
            eq(hrPayrollAcknowledgement.companyId, ctx.companyId),
            eq(hrPayrollAcknowledgement.publicationId, pub.id),
            management
              ? undefined
              : eq(hrPayrollAcknowledgement.userId, ctx.userId)
          )
        )
        .limit(1)
    : [];
  let sourceCurrent: boolean | null = null;
  const issueCodes: string[] = [];
  if (management && calc && payroll.status !== 'void') {
    try {
      if (payroll.windowId) {
        const wi = parseWindowIntent(JSON.parse(calc.inputJson));
        sourceCurrent =
          payroll.status === 'draft'
            ? (await preparePayrollWindowSources(ctx, wi, payroll))
                .sourceFingerprint === calc.sourceFingerprint
            : (
                await preparePayrollSources(ctx, sourceIntent(wi), payroll, {
                  window: wi.window,
                })
              ).sourceFingerprint ===
              JSON.parse(calc.sourceJson).baseSourceFingerprint;
      } else {
        const intent = parseIntent(JSON.parse(calc.inputJson));
        const frozenClaimsForRead =
          payroll.status === 'approved' && intent.claimRequestIds?.length
            ? await verifyFrozenPayrollClaims(
                ctx,
                payroll.id,
                payroll.personId,
                calc.id,
                JSON.parse(calc.sourceJson).state.expenseClaimSources
              )
            : undefined;
        sourceCurrent =
          (
            await preparePayrollSources(ctx, intent, payroll, {
              frozenClaimsForRead,
              internalRoster:
                process.env.HR_PAYROLL_ROSTER_ENABLED === 'true'
                  ? 'business_date_per_request'
                  : undefined,
            })
          ).sourceFingerprint === calc.sourceFingerprint;
      }
    } catch (e) {
      if (
        e instanceof HrError ||
        e instanceof z.ZodError ||
        e instanceof SyntaxError
      ) {
        sourceCurrent = false;
        issueCodes.push(
          e instanceof PayrollClaimDisabledError
            ? 'payroll_claim_disabled'
            : 'payroll_source_unavailable'
        );
      } else throw e;
    }
  }
  const snapshot = payrollSnapshot(payroll),
    intent = calc
      ? payroll.windowId
        ? sourceIntent(parseWindowIntent(JSON.parse(calc.inputJson)))
        : parseIntent(JSON.parse(calc.inputJson))
      : null;
  if (
    !management &&
    (payroll.mode !== 'source' || !pub || pub.status !== 'published')
  )
    throw new HrError('Historical payroll publication is unavailable.', 409);
  if (!management && !Array.isArray(snapshot?.allocations))
    throw new HrError('Historical payroll allocations are unavailable.', 409);
  const adoptedLineage = await findLineage(ctx, payroll.id);
  const base = summaryDto(
    payroll,
    people[0]?.fullName ?? '',
    pub,
    ackRows[0],
    management ? (people[0]?.personnelCode ?? '') : undefined
  );
  const writer = management && ctx.permissions.includes('payroll.write'),
    approver = management && ctx.permissions.includes('payroll.approve'),
    voidable =
      !adoptedLineage &&
      !payroll.adjustmentCaseId &&
      payroll.mode === 'source' &&
      ['draft', 'approved'].includes(payroll.status) &&
      payroll.paidCents === 0 &&
      payroll.bankReservedCents === 0;
  const result: PayrollSettlementDetail = {
    ...base,
    projection: management ? 'management' : 'employee',
    sourceCurrent,
    calculationId: calc?.id ?? null,
    calculationRevision: calc?.revision ?? null,
    sourceFingerprint: management ? (calc?.sourceFingerprint ?? null) : null,
    periodDetails: {
      key: payroll.period,
      startOn: `${payroll.period}-01`,
      endOn: new Date(
        Date.UTC(
          Number(payroll.period.slice(0, 4)),
          Number(payroll.period.slice(5, 7)),
          0
        )
      )
        .toISOString()
        .slice(0, 10),
      timezone: calc
        ? (JSON.parse(calc.sourceJson).state.period.timezone as string)
        : companies[0]!.timezone,
    },
    frozenIdentity: safePayrollIdentity(
      (snapshot?.frozenIdentity as
        | PayrollSettlementFrozenIdentity
        | undefined) ?? null
    ),
    leaveSnapshot:
      (snapshot?.leaveSnapshot as PayrollSettlementLeaveSnapshot | undefined) ??
      null,
    allocationCount: management
      ? Number(allocations[0]?.n ?? 0)
      : (snapshot!.allocations as unknown[]).length,
    paymentCount: management ? Number(payments[0]?.n ?? 0) : null,
    currentPayment: unavailableCurrentPayment(),
    publication: pub
      ? publicationDto(ctx, payroll, pub, ackRows[0], management)
      : null,
    employeeNote:
      typeof snapshot?.employeeNote === 'string'
        ? snapshot.employeeNote
        : (intent?.employeeNote ?? ''),
    managementNote: management ? payroll.notes : null,
    intent: management ? intent : null,
    replacesPayrollId: management ? payroll.replacesPayrollId : null,
    replacedByPayrollId: management ? (replaced[0]?.id ?? null) : null,
    lineCount: saved?.lines.length ?? JSON.parse(payroll.linesJson).length,
    sourceCount: saved?.sources.length ?? 0,
    provenanceCount: saved?.provenances.length ?? 0,
    sliceCount: saved?.slices.length ?? 0,
    issueCodes,
    canRefresh:
      writer && payroll.mode === 'source' && payroll.status === 'draft',
    canApprove:
      approver &&
      payroll.mode === 'source' &&
      payroll.status === 'draft' &&
      sourceCurrent === true &&
      payroll.createdBy !== ctx.userId &&
      !!calc &&
      calc.createdBy !== ctx.userId &&
      payroll.personId !== ctx.personId,
    canAllocate:
      writer &&
      payroll.status === 'draft' &&
      !payroll.adjustmentCaseId &&
      !adoptedLineage,
    canVoid: approver && voidable,
    canVoidAndReopen: approver && voidable,
    canPublish:
      writer &&
      payroll.mode === 'source' &&
      payroll.status === 'approved' &&
      pub?.status !== 'published',
    canReadSources: !!calc,
  };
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
  result.currentPayment = await currentPayment(ctx, final.payroll, management);
  if (!management && raw.view === 'payroll') {
    const disclosed = await readPublishedFinancialSnapshot(ctx, payroll.id);
    result.publishedFinancialSnapshot = disclosed;
    result.paymentCount = disclosed?.payments.length ?? null;
    result.paymentCountAsOf = disclosed?.asOf ?? null;
    result.publicVersionBasis = 'payroll_publication_revision';
    result.settlementRepresentation = 'published_financial_v4';
    await requirePayrollRead(ctx, payroll.id, 'mine');
    const references = JSON.stringify(disclosed?.cases ?? []);
    const sourceReferences = JSON.stringify(disclosed?.sources ?? []);
    const [stillPublished] = await db()
      .select({ id: hrPayrollPublication.id })
      .from(hrPayrollPublication)
      .where(
        and(
          eq(hrPayrollPublication.companyId, ctx.companyId),
          eq(hrPayrollPublication.personId, ctx.personId!),
          eq(hrPayrollPublication.payrollId, payroll.id),
          eq(hrPayrollPublication.id, pub!.id),
          eq(hrPayrollPublication.calculationId, payroll.currentCalculationId!),
          eq(hrPayrollPublication.status, 'published'),
          eq(hrPayrollPublication.revision, pub!.revision),
          eq(hrPayrollPublication.contentVersion, pub!.contentVersion),
          eq(hrPayrollPublication.version, pub!.version),
          finalEmployeeAuthorization(ctx),
          sql`exists(select 1 from ${hrPayroll} p where p.id=${payroll.id} and p.company_id=${ctx.companyId} and p.person_id=${ctx.personId!} and p.status=${payroll.status} and p.current_calculation_id=${payroll.currentCalculationId} and p.snapshot_json=${payroll.snapshotJson})`,
          sql`not exists(select 1 from json_each(${references}) r where not exists(select 1 from ${hrPayrollAdjustmentPublication} a where a.company_id=${ctx.companyId} and a.person_id=${ctx.personId!} and a.id=json_extract(r.value,'$.publicationId') and a.case_id=json_extract(r.value,'$.caseId') and a.calculation_id=json_extract(r.value,'$.calculationId') and a.status='published'))`,
          sql`not exists(select 1 from json_each(${sourceReferences}) r where not exists(select 1 from ${hrLeaveSourcePublication} p where p.company_id=${ctx.companyId} and p.person_id=${ctx.personId!} and p.payroll_id=${payroll.id} and p.id=json_extract(r.value,'$.publicationId') and p.posting_id=json_extract(r.value,'$.postingId') and p.correction_id=json_extract(r.value,'$.correctionId') and p.status='published'))`
        )
      );
    if (!stillPublished) throw new HrError(CHANGED, 409);
    if (!windowV2) result.version = pub!.revision;
  }
  return result;
}
