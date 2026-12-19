import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import { hrLeaveSourcePublication } from '@/config/db/hr-leave-source-publication-schema';
import {
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentPublication,
  hrPayrollLineage,
} from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollPublicFinancialSnapshot } from '@/config/db/hr-payroll-public-financial-schema';
import { hrPayrollPublication } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission, auditLogValues, permissionGuard } from '../core';
import { requirePayrollRead } from '../payroll-settlement/access';
import {
  payrollSnapshot,
  payrollTotals,
} from '../payroll-settlement/read-model';
import { captureSettlement, findLineage } from './financial';
import {
  current,
  HrError,
  id,
  key,
  payrollGuard,
  reason,
  setCondition,
  stable,
} from './shared';

const money = z.number().int().nonnegative();
export const payloadSchema = z
  .object({
    format: z.literal('published_financial_v1'),
    publicationId: z.string(),
    payrollId: z.string(),
    personId: z.string(),
    asOf: z.number().int().nonnegative(),
    cases: z.array(
      z.object({
        caseId: z.string(),
        calculationId: z.string(),
        publicationId: z.string(),
      })
    ),
    sources: z
      .array(
        z.object({
          publicationId: z.string(),
          postingId: z.string(),
          correctionId: z.string(),
          signedDeltaCents: z.number().int(),
          approvedAt: z.number().int(),
        })
      )
      .max(20)
      .default([]),
    payments: z
      .array(
        z.object({
          kind: z.enum(['payroll_payment', 'payroll_reversal']),
          status: z.enum(['posted', 'reversed']),
          paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          amountCents: money,
        })
      )
      .max(1000),
    earnedCents: money,
    settledAdvanceCents: money,
    targetNetCents: money,
    paidCents: money,
    returnedCents: money,
    netCashCents: money,
    payableCents: money,
    bankReservedCents: money,
    availableToPayCents: money,
    recoverableCents: money,
  })
  .strict();
export type PublishedFinancialSnapshot = z.infer<typeof payloadSchema>;

/** A finance user's explicit disclosure, not a bank transfer or a live balance. */
export async function publishFinancialSnapshot(ctx: HrContext, raw: unknown) {
  await current(ctx);
  assertPermission(ctx, 'payroll.write');
  assertPermission(ctx, 'finance.read');
  const data = z
    .object({
      id,
      publicationId: id,
      reason,
      confirmedRelease: z.literal(true),
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const [prior] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, data.idempotencyKey)
      )
    );
  if (prior) {
    if (
      prior.actorId !== ctx.userId ||
      prior.action !== 'payroll-financial.publish' ||
      prior.fingerprint !== stable(data)
    )
      throw new HrError(
        'Idempotency key already used for a different request',
        409
      );
    return JSON.parse(prior.resultJson);
  }
  const { payroll } = await requirePayrollRead(ctx, data.id, 'management');
  if (
    payroll.mode !== 'source' ||
    payroll.status !== 'approved' ||
    payroll.adjustmentCaseId ||
    !payroll.currentCalculationId
  )
    throw new HrError('The original approved payroll is unavailable.', 409);
  payrollSnapshot(payroll);
  const [publication] = await db()
    .select()
    .from(hrPayrollPublication)
    .where(
      and(
        eq(hrPayrollPublication.companyId, ctx.companyId),
        eq(hrPayrollPublication.id, data.publicationId),
        eq(hrPayrollPublication.payrollId, payroll.id),
        eq(hrPayrollPublication.personId, payroll.personId)
      )
    );
  if (
    !publication ||
    publication.status !== 'published' ||
    publication.calculationId !== payroll.currentCalculationId
  )
    throw new HrError('The payroll publication changed.', 409);
  const lineage = await findLineage(ctx, payroll.id);
  if (lineage && lineage.originalPayrollId !== payroll.id)
    throw new HrError('Original payroll required.', 409);
  const captured = lineage ? await captureSettlement(ctx, lineage) : null;
  const paymentWhere = and(
    eq(hrPayment.companyId, ctx.companyId),
    eq(hrPayment.payrollId, payroll.id)
  )!;
  const payments: Array<typeof hrPayment.$inferSelect> = captured
    ? captured.payments
    : await db()
        .select()
        .from(hrPayment)
        .where(paymentWhere)
        .orderBy(hrPayment.id);
  if (payments.length > 1000)
    throw new HrError('Too many payment records for publication.', 409);
  const cases: Array<typeof hrPayrollAdjustment.$inferSelect> = lineage
    ? await db()
        .select()
        .from(hrPayrollAdjustment)
        .where(
          and(
            eq(hrPayrollAdjustment.companyId, ctx.companyId),
            eq(hrPayrollAdjustment.lineageId, lineage.id),
            eq(hrPayrollAdjustment.status, 'approved')
          )
        )
    : [];
  if (cases.length > 20)
    throw new HrError(
      'Too many adjustment publications for this financial snapshot.',
      409
    );
  const sourcePostings = lineage
    ? await db()
        .select()
        .from(hrLeaveSourcePosting)
        .where(
          and(
            eq(hrLeaveSourcePosting.companyId, ctx.companyId),
            eq(hrLeaveSourcePosting.lineageId, lineage.id)
          )
        )
    : [];
  const sources: Array<{
    publicationId: string;
    postingId: string;
    correctionId: string;
    signedDeltaCents: number;
    approvedAt: number;
  }> = [];
  for (const source of sourcePostings) {
    if (source.personId !== payroll.personId || source.payrollId !== payroll.id)
      throw new HrError('Invalid leave-source correction.', 409);
    const [published] = await db()
      .select()
      .from(hrLeaveSourcePublication)
      .where(
        and(
          eq(hrLeaveSourcePublication.companyId, ctx.companyId),
          eq(hrLeaveSourcePublication.personId, payroll.personId),
          eq(hrLeaveSourcePublication.payrollId, payroll.id),
          eq(hrLeaveSourcePublication.postingId, source.id),
          eq(hrLeaveSourcePublication.correctionId, source.correctionId),
          eq(
            hrLeaveSourcePublication.sourceFingerprint,
            source.targetFingerprint
          ),
          eq(hrLeaveSourcePublication.status, 'published')
        )
      )
      .limit(1);
    if (!published)
      throw new HrError(
        'Publish all approved leave-source corrections before disclosing financial information.',
        409
      );
    sources.push({
      publicationId: published.id,
      postingId: source.id,
      correctionId: source.correctionId,
      signedDeltaCents: source.signedDeltaCents,
      approvedAt: source.approvedAt,
    });
  }
  const refs: Array<{
    caseId: string;
    calculationId: string;
    publicationId: string;
  }> = [];
  for (const c of cases) {
    const [p] = await db()
      .select()
      .from(hrPayrollAdjustmentPublication)
      .where(
        and(
          eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
          eq(hrPayrollAdjustmentPublication.caseId, c.id),
          eq(hrPayrollAdjustmentPublication.personId, payroll.personId),
          eq(
            hrPayrollAdjustmentPublication.calculationId,
            c.currentCalculationId!
          ),
          eq(hrPayrollAdjustmentPublication.status, 'published')
        )
      )
      .limit(1);
    if (!p)
      throw new HrError(
        'Publish all approved adjustments before disclosing financial information.',
        409
      );
    refs.push({
      caseId: c.id,
      calculationId: c.currentCalculationId!,
      publicationId: p.id,
    });
  }
  const [latest] = await db()
    .select()
    .from(hrPayrollPublicFinancialSnapshot)
    .where(
      and(
        eq(hrPayrollPublicFinancialSnapshot.companyId, ctx.companyId),
        eq(hrPayrollPublicFinancialSnapshot.payrollId, payroll.id),
        eq(hrPayrollPublicFinancialSnapshot.publicationId, publication.id)
      )
    )
    .orderBy(desc(hrPayrollPublicFinancialSnapshot.revision))
    .limit(1);
  const totals = payrollTotals(payroll),
    now = Date.now(),
    point = captured?.point;
  const payload = payloadSchema.parse({
    format: 'published_financial_v1',
    publicationId: publication.id,
    payrollId: payroll.id,
    personId: payroll.personId,
    asOf: now,
    cases: refs,
    sources,
    payments: payments.map((p) => ({
      kind: p.kind,
      status: p.status,
      paidOn: p.paidOn,
      amountCents: p.amountCents,
    })),
    earnedCents:
      point?.earnedCents ?? totals.grossCents - totals.otherDeductionsCents,
    settledAdvanceCents: point?.settledAdvanceCents ?? totals.allocatedCents,
    targetNetCents: point?.targetNetCents ?? totals.netCents,
    paidCents: point?.paidCents ?? payroll.paidCents,
    returnedCents: point?.returnedCents ?? 0,
    netCashCents: point?.netCashCents ?? payroll.paidCents,
    payableCents: point?.payableCents ?? totals.netCents - payroll.paidCents,
    bankReservedCents: point?.bankReservedCents ?? payroll.bankReservedCents,
    availableToPayCents: point
      ? point.payableCents - point.bankReservedCents
      : totals.netCents - payroll.paidCents - payroll.bankReservedCents,
    recoverableCents: point?.recoverableCents ?? 0,
  });
  const snapshotId = getUuid(),
    result = { id: snapshotId, version: 1, payrollId: payroll.id };
  const noHidden = lineage
    ? sql`not exists(select 1 from ${hrPayrollAdjustment} c where c.company_id=${ctx.companyId} and c.lineage_id=${lineage.id} and c.status='approved' and not exists(select 1 from ${hrPayrollAdjustmentPublication} p where p.company_id=c.company_id and p.case_id=c.id and p.person_id=${payroll.personId} and p.calculation_id=c.current_calculation_id and p.status='published')) and not exists(select 1 from ${hrLeaveSourcePosting} l where l.company_id=${ctx.companyId} and l.lineage_id=${lineage.id} and not exists(select 1 from ${hrLeaveSourcePublication} p where p.company_id=l.company_id and p.person_id=l.person_id and p.payroll_id=l.payroll_id and p.posting_id=l.id and p.correction_id=l.correction_id and p.source_fingerprint=l.target_fingerprint and p.status='published'))`
    : sql`not exists(select 1 from ${hrPayrollLineage} l where l.company_id=${ctx.companyId} and l.original_payroll_id=${payroll.id})`;
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrPayroll} p where p.id=${payroll.id} and p.company_id=${ctx.companyId} and p.version=${payroll.version} and p.current_calculation_id=${payroll.currentCalculationId} and p.status='approved') and exists(select 1 from ${hrPayrollPublication} p where p.id=${publication.id} and p.company_id=${ctx.companyId} and p.person_id=${payroll.personId} and p.version=${publication.version} and p.status='published') and ${noHidden}`
      ),
      payrollGuard(
        ctx,
        sql`coalesce((select max(revision) from ${hrPayrollPublicFinancialSnapshot} f where f.company_id=${ctx.companyId} and f.payroll_id=${payroll.id} and f.publication_id=${publication.id}),0)=${latest?.revision ?? 0}`
      ),
      ...refs.map((ref) =>
        payrollGuard(
          ctx,
          sql`exists(select 1 from ${hrPayrollAdjustmentPublication} p where p.id=${ref.publicationId} and p.company_id=${ctx.companyId} and p.person_id=${payroll.personId} and p.case_id=${ref.caseId} and p.calculation_id=${ref.calculationId} and p.status='published')`
        )
      ),
      ...sources.map((ref) =>
        payrollGuard(
          ctx,
          sql`exists(select 1 from ${hrLeaveSourcePublication} p join ${hrLeaveSourcePosting} s on s.id=p.posting_id and s.company_id=p.company_id where p.id=${ref.publicationId} and p.company_id=${ctx.companyId} and p.person_id=${payroll.personId} and p.payroll_id=${payroll.id} and p.posting_id=${ref.postingId} and p.correction_id=${ref.correctionId} and p.status='published' and p.source_fingerprint=s.target_fingerprint)`
        )
      ),
      ...(captured?.guards() ?? []),
      ...(!captured
        ? [
            payrollGuard(
              ctx,
              setCondition(hrPayment, paymentWhere, payments, [
                'id',
                'version',
                'kind',
                'status',
                'amountCents',
                'paidOn',
                'payrollId',
                'reversesPaymentId',
              ])
            ),
          ]
        : []),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: data.idempotencyKey,
        action: 'payroll-financial.publish',
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: now,
      }),
      q.insert(hrPayrollPublicFinancialSnapshot).values({
        id: snapshotId,
        companyId: ctx.companyId,
        personId: payroll.personId,
        payrollId: payroll.id,
        publicationId: publication.id,
        revision: (latest?.revision ?? 0) + 1,
        capturedAt: now,
        payloadJson: JSON.stringify(payload),
        publishedBy: ctx.userId,
        createdAt: now,
      }),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll',
          entityId: payroll.id,
          personId: payroll.personId,
          action: 'payroll-financial.publish',
          sensitivity: 'finance',
          reason: data.reason,
          after: result,
        })
      ),
    ]);
  } catch (e) {
    const [retry] = await db()
      .select()
      .from(hrOperationReceipt)
      .where(
        and(
          eq(hrOperationReceipt.companyId, ctx.companyId),
          eq(hrOperationReceipt.requestKey, data.idempotencyKey)
        )
      );
    if (
      retry &&
      retry.actorId === ctx.userId &&
      retry.action === 'payroll-financial.publish' &&
      retry.fingerprint === stable(data)
    )
      return JSON.parse(retry.resultJson);
    throw e;
  }
  return result;
}

/** Select by public records only; never inspect hidden cases or live financial state. */
export async function readPublishedFinancialSnapshot(
  ctx: HrContext,
  payrollId: string,
  scope: 'mine' | 'management' = 'mine'
): Promise<PublishedFinancialSnapshot | null> {
  const { payroll } = await requirePayrollRead(ctx, payrollId, scope);
  const [pub] = await db()
    .select()
    .from(hrPayrollPublication)
    .where(
      and(
        eq(hrPayrollPublication.companyId, ctx.companyId),
        eq(hrPayrollPublication.payrollId, payroll.id),
        eq(hrPayrollPublication.personId, payroll.personId),
        eq(hrPayrollPublication.status, 'published')
      )
    )
    .limit(1);
  if (!pub || pub.calculationId !== payroll.currentCalculationId) return null;
  const [snapshot] = await db()
    .select()
    .from(hrPayrollPublicFinancialSnapshot)
    .where(
      and(
        eq(hrPayrollPublicFinancialSnapshot.companyId, ctx.companyId),
        eq(hrPayrollPublicFinancialSnapshot.personId, payroll.personId),
        eq(hrPayrollPublicFinancialSnapshot.payrollId, payroll.id),
        eq(hrPayrollPublicFinancialSnapshot.publicationId, pub.id)
      )
    )
    .orderBy(desc(hrPayrollPublicFinancialSnapshot.revision))
    .limit(1);
  if (!snapshot) return null;
  const value = payloadSchema.parse(JSON.parse(snapshot.payloadJson));
  if (
    value.publicationId !== pub.id ||
    value.payrollId !== payroll.id ||
    value.personId !== payroll.personId ||
    value.asOf !== snapshot.capturedAt
  )
    throw new HrError('Published financial snapshot is invalid.', 409);
  for (const ref of value.cases) {
    const [p] = await db()
      .select({ id: hrPayrollAdjustmentPublication.id })
      .from(hrPayrollAdjustmentPublication)
      .where(
        and(
          eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
          eq(hrPayrollAdjustmentPublication.personId, payroll.personId),
          eq(hrPayrollAdjustmentPublication.id, ref.publicationId),
          eq(hrPayrollAdjustmentPublication.caseId, ref.caseId),
          eq(hrPayrollAdjustmentPublication.calculationId, ref.calculationId),
          eq(hrPayrollAdjustmentPublication.status, 'published')
        )
      );
    if (!p) return null;
  }
  for (const ref of value.sources) {
    const [p] = await db()
      .select({ id: hrLeaveSourcePublication.id })
      .from(hrLeaveSourcePublication)
      .where(
        and(
          eq(hrLeaveSourcePublication.companyId, ctx.companyId),
          eq(hrLeaveSourcePublication.personId, payroll.personId),
          eq(hrLeaveSourcePublication.payrollId, payroll.id),
          eq(hrLeaveSourcePublication.id, ref.publicationId),
          eq(hrLeaveSourcePublication.postingId, ref.postingId),
          eq(hrLeaveSourcePublication.correctionId, ref.correctionId),
          eq(hrLeaveSourcePublication.status, 'published')
        )
      );
    if (!p) return null;
  }
  await requirePayrollRead(ctx, payroll.id, scope);
  const [last] = await db()
    .select({
      id: hrPayrollPublication.id,
      version: hrPayrollPublication.version,
      status: hrPayrollPublication.status,
    })
    .from(hrPayrollPublication)
    .where(
      and(
        eq(hrPayrollPublication.id, pub.id),
        eq(hrPayrollPublication.companyId, ctx.companyId)
      )
    );
  if (!last || last.status !== 'published' || last.version !== pub.version)
    throw new HrError('Payroll publication changed.', 409);
  for (const ref of value.cases) {
    const [p] = await db()
      .select({ id: hrPayrollAdjustmentPublication.id })
      .from(hrPayrollAdjustmentPublication)
      .where(
        and(
          eq(hrPayrollAdjustmentPublication.companyId, ctx.companyId),
          eq(hrPayrollAdjustmentPublication.personId, payroll.personId),
          eq(hrPayrollAdjustmentPublication.id, ref.publicationId),
          eq(hrPayrollAdjustmentPublication.caseId, ref.caseId),
          eq(hrPayrollAdjustmentPublication.calculationId, ref.calculationId),
          eq(hrPayrollAdjustmentPublication.status, 'published')
        )
      );
    if (!p) throw new HrError('Payroll publication changed.', 409);
  }
  for (const ref of value.sources) {
    const [p] = await db()
      .select({ id: hrLeaveSourcePublication.id })
      .from(hrLeaveSourcePublication)
      .where(
        and(
          eq(hrLeaveSourcePublication.companyId, ctx.companyId),
          eq(hrLeaveSourcePublication.personId, payroll.personId),
          eq(hrLeaveSourcePublication.payrollId, payroll.id),
          eq(hrLeaveSourcePublication.id, ref.publicationId),
          eq(hrLeaveSourcePublication.postingId, ref.postingId),
          eq(hrLeaveSourcePublication.correctionId, ref.correctionId),
          eq(hrLeaveSourcePublication.status, 'published')
        )
      );
    if (!p) throw new HrError('Payroll publication changed.', 409);
  }
  return value;
}
