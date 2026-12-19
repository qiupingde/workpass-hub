import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveSourceCorrection } from '@/config/db/hr-leave-source-correction-schema';
import { hrLeaveSourcePosting } from '@/config/db/hr-leave-source-posting-schema';
import {
  hrPayrollLineage,
  hrPayrollObligation,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { prepareManagedDecision } from '../leave-management/requests';
import { prepareLeaveSource } from './leave-source';
import { persist, previous } from './persistence';
import {
  boundedJson,
  CHANGED_ADJUSTMENT,
  hash,
  HrError,
  id,
  key,
  manager,
  payrollGuard,
  reason,
  version,
} from './shared';

/** Atomic joint final review for the supported fully paid, single-period case. */
export async function approveLateLeaveSource(ctx: HrContext, raw: unknown) {
  await manager(ctx, 'payroll.approve');
  const [schema] = await db()
    .select({
      ready: sql<number>`exists(select 1 from sqlite_master where type='table' and name='hr_leave_source_posting') and exists(select 1 from sqlite_master where type='table' and name='hr_leave_source_return')`,
    })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId))
    .limit(1);
  if (!Number(schema?.ready))
    throw new HrError(
      'Leave source posting requires the database migration.',
      503
    );
  const data = z
    .object({
      id,
      version,
      expectedSourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      reason,
      idempotencyKey: key,
    })
    .strict()
    .parse(raw);
  const prior = await previous(ctx, 'leaveSource.approve', data);
  if (prior) return prior;
  const [c] = await db()
    .select()
    .from(hrLeaveSourceCorrection)
    .where(
      and(
        eq(hrLeaveSourceCorrection.companyId, ctx.companyId),
        eq(hrLeaveSourceCorrection.id, data.id)
      )
    )
    .limit(1);
  if (
    !c ||
    c.status !== 'draft' ||
    c.version !== data.version ||
    c.kind !== 'late_leave' ||
    c.sourceFingerprint !== data.expectedSourceFingerprint
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  if (c.createdBy === ctx.userId || c.personId === ctx.personId)
    throw new HrError(
      'The creator or beneficiary cannot approve this adjustment.',
      403
    );
  try {
    if (hash(JSON.parse(c.snapshotJson)) !== c.sourceFingerprint)
      throw Error('snapshot');
  } catch {
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  }
  const p = await prepareLeaveSource(ctx, {
    kind: 'late_leave',
    requestId: c.requestId,
  });
  const e = p.estimate;
  if (
    !e ||
    p.sourceFingerprint !== c.sourceFingerprint ||
    p.sourceFingerprint !== data.expectedSourceFingerprint ||
    !p.snapshot.estimate ||
    e.original.lineage ||
    e.original.payroll.bankReservedCents !== 0 ||
    e.netPaidCents <= 0 ||
    e.netPaidCents !==
      e.original.payroll.grossCents -
        e.original.payroll.otherDeductionsCents -
        e.original.payroll.allocatedCents ||
    e.signedDeltaCents >= 0 ||
    e.targetNetCents < 0
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  const now = Date.now(),
    lineageId = getUuid(),
    obligationId = getUuid(),
    postingId = getUuid();
  const decision = await prepareManagedDecision(
    ctx,
    'review',
    {
      id: p.request.id,
      version: p.request.version,
      decision: 'approved',
      reason: data.reason,
    },
    p.request,
    { id: postingId, correctionId: c.id, payrollId: e.original.payroll.id }
  );
  if (!decision) throw new HrError('Managed leave approval is required.', 409);
  const before = {
    earnedCents:
      e.original.payroll.grossCents - e.original.payroll.otherDeductionsCents,
    settledAdvanceCents: e.original.payroll.allocatedCents,
    targetNetCents: e.netPaidCents,
    paidCents: e.netPaidCents,
    returnedCents: 0,
    netCashCents: e.netPaidCents,
    payableCents: 0,
    bankReservedCents: 0,
    recoverableCents: 0,
    obligations: [
      {
        id: obligationId,
        payrollId: e.original.payroll.id,
        balanceCents: 0,
        releasedCents: 0,
      },
    ],
  };
  const after = {
    ...before,
    earnedCents: e.targetEarnedCents,
    targetNetCents: e.targetNetCents,
    recoverableCents: e.recoverableCents,
  };
  if (
    after.targetNetCents !== after.netCashCents - after.recoverableCents ||
    e.payableCents !== 0
  )
    throw new HrError(CHANGED_ADJUSTMENT, 409);
  return persist(
    ctx,
    'leaveSource.approve',
    data,
    { entity: 'adjustment', id: c.id, caseId: c.id, version: c.version },
    c.personId,
    (q) => [
      ...p.guards(),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrLeaveSourceCorrection} where ${hrLeaveSourceCorrection.id}=${c.id} and ${hrLeaveSourceCorrection.companyId}=${ctx.companyId} and ${hrLeaveSourceCorrection.status}='draft' and ${hrLeaveSourceCorrection.version}=${c.version} and ${hrLeaveSourceCorrection.createdBy}<>${ctx.userId} and ${hrLeaveSourceCorrection.personId}<>${ctx.personId ?? ''} and ${hrLeaveSourceCorrection.sourceFingerprint}=${c.sourceFingerprint} and ${hrLeaveSourceCorrection.snapshotJson}=${c.snapshotJson}) and not exists(select 1 from ${hrLeaveSourcePosting} where ${hrLeaveSourcePosting.companyId}=${ctx.companyId} and (${hrLeaveSourcePosting.correctionId}=${c.id} or ${hrLeaveSourcePosting.requestId}=${c.requestId}))`
      ),
      q.insert(hrPayrollLineage).values({
        id: lineageId,
        companyId: ctx.companyId,
        personId: c.personId,
        originalPayrollId: e.original.payroll.id,
        originalFingerprint: e.originalFingerprint,
        earnedCents: e.targetEarnedCents,
        settledAdvanceCents: e.original.payroll.allocatedCents,
        returnedCents: 0,
        recoverableCents: e.recoverableCents,
        valuationsJson: boundedJson(e.targetAtoms),
        version: 1,
        createdAt: now,
        updatedAt: now,
        createdBy: ctx.userId,
      }),
      q.insert(hrPayrollObligation).values({
        id: obligationId,
        companyId: ctx.companyId,
        personId: c.personId,
        lineageId,
        payrollId: e.original.payroll.id,
        caseId: null,
        sequence: 0,
        balanceCents: 0,
        releasedCents: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
        createdBy: ctx.userId,
      }),
      q.insert(hrLeaveSourcePosting).values({
        id: postingId,
        companyId: ctx.companyId,
        personId: c.personId,
        correctionId: c.id,
        requestId: c.requestId,
        payrollId: e.original.payroll.id,
        lineageId,
        originalFingerprint: e.originalFingerprint,
        targetFingerprint: e.targetValuationFingerprint,
        targetAtomsJson: boundedJson(e.targetAtoms),
        signedDeltaCents: e.signedDeltaCents,
        lineageVersion: 1,
        beforeJson: boundedJson(before),
        afterJson: boundedJson(after),
        reviewerId: ctx.userId,
        approvedAt: now,
      }),
      ...decision.build(q),
      ...e.ledger.steps(q, null, c.id),
    ]
  );
}
