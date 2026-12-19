import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import {
  claimPaymentAllocation,
  claimPayrollCashEvent,
  claimRequest,
} from '@/config/db/hr-claim-schema';
import { hrPayment } from '@/config/db/hr-operations-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';

import { assertCurrentContext, permissionGuard } from '../core';
import { hash, HrError, payrollGuard, setCondition } from './shared';

/** Resolve approved, wholly unpaid claims from trusted storage, never from client-supplied amounts. */
export async function preparePayrollClaimSources(
  ctx: HrContext,
  personId: string,
  rawIds: unknown
) {
  await assertCurrentContext(ctx);
  if (
    ctx.role !== 'finance' ||
    !ctx.permissions.includes('payment.write') ||
    !ctx.permissions.includes('finance.read')
  )
    throw new HrError('Only authorized finance may select claim sources.', 403);
  const ids = z.array(z.string().min(1).max(100)).min(1).max(5).parse(rawIds);
  if (new Set(ids).size !== ids.length)
    throw new HrError('Duplicate claim source.', 422);
  const sorted = [...ids].sort();
  const condition = and(
    eq(claimRequest.companyId, ctx.companyId),
    eq(claimRequest.personId, personId),
    inArray(claimRequest.id, sorted)
  )!;
  const records: Array<typeof claimRequest.$inferSelect> = await db()
    .select()
    .from(claimRequest)
    .where(condition)
    .orderBy(claimRequest.id);
  if (
    records.length !== sorted.length ||
    records.some(
      (r) =>
        r.status !== 'approved' ||
        r.currency !== 'SGD' ||
        r.paidCents !== 0 ||
        r.allocatedCents !== 0
    )
  )
    throw new HrError('Claim source is unavailable or already allocated.', 409);
  const allocations = await db()
    .select({ id: claimPaymentAllocation.id })
    .from(claimPaymentAllocation)
    .where(
      and(
        eq(claimPaymentAllocation.companyId, ctx.companyId),
        inArray(claimPaymentAllocation.requestId, sorted),
        inArray(claimPaymentAllocation.state, ['reserved', 'paid'])
      )
    )
    .limit(1);
  if (allocations.length)
    throw new HrError('Claim source is unavailable or already allocated.', 409);
  const snapshots = records.map((r) => ({
    id: r.id,
    version: r.version,
    personId: r.personId,
    amountCents: r.amountCents,
    currency: r.currency,
    category: r.category,
    policyId: r.policyId,
  }));
  return {
    snapshots,
    fingerprint: hash(snapshots),
    guards: () => [
      permissionGuard(ctx),
      payrollGuard(
        ctx,
        setCondition(claimRequest, condition, records, [
          'id',
          'version',
          'status',
          'personId',
          'currency',
          'amountCents',
          'paidCents',
          'allocatedCents',
          'category',
          'policyId',
        ])
      ),
      payrollGuard(
        ctx,
        sql`not exists(select 1 from ${claimPaymentAllocation} allocation where allocation.company_id=${ctx.companyId} and allocation.request_id in(select value from json_each(${JSON.stringify(sorted)})) and allocation.state in ('reserved','paid'))`
      ),
    ],
  };
}

type SavedClaimSnapshot = {
  id: string;
  version: number;
  personId: string;
  amountCents: number;
  currency: string;
  category: string;
  policyId: string;
};
/** Verify current reserved/paid lineage against the immutable approved calculation. */
export async function verifyFrozenPayrollClaims(
  ctx: HrContext,
  payrollId: string,
  personId: string,
  calculationId: string,
  raw: unknown
): Promise<SavedClaimSnapshot[]> {
  const snapshots = z
    .array(
      z
        .object({
          id: z.string().min(1).max(100),
          version: z.number().int().positive(),
          personId: z.string(),
          amountCents: z.number().int().positive(),
          currency: z.literal('SGD'),
          category: z.string(),
          policyId: z.string(),
        })
        .strict()
    )
    .min(1)
    .max(5)
    .parse(raw);
  const ids = snapshots.map((s) => s.id);
  if (
    new Set(ids).size !== ids.length ||
    snapshots.some((s) => s.personId !== personId)
  )
    throw new HrError('Frozen reimbursement sources are invalid.', 409);
  const sources: Array<typeof hrPayrollSourceClaim.$inferSelect> = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.companyId, ctx.companyId),
        eq(hrPayrollSourceClaim.payrollId, payrollId),
        eq(hrPayrollSourceClaim.status, 'active'),
        eq(hrPayrollSourceClaim.sourceKind, 'expense_claim')
      )
    );
  const allocations: Array<typeof claimPaymentAllocation.$inferSelect> =
    await db()
      .select()
      .from(claimPaymentAllocation)
      .where(
        and(
          eq(claimPaymentAllocation.companyId, ctx.companyId),
          inArray(claimPaymentAllocation.requestId, ids),
          inArray(claimPaymentAllocation.state, ['reserved', 'paid'])
        )
      );
  const claims: Array<typeof claimRequest.$inferSelect> = await db()
    .select()
    .from(claimRequest)
    .where(
      and(
        eq(claimRequest.companyId, ctx.companyId),
        inArray(claimRequest.id, ids)
      )
    );
  const paymentIds = allocations
    .filter((a) => a.state === 'paid' && a.evidenceId)
    .map((a) => a.evidenceId!);
  const payments: Array<typeof hrPayment.$inferSelect> = paymentIds.length
    ? await db()
        .select()
        .from(hrPayment)
        .where(
          and(
            eq(hrPayment.companyId, ctx.companyId),
            inArray(hrPayment.id, paymentIds)
          )
        )
    : [];
  const cashEvents: Array<typeof claimPayrollCashEvent.$inferSelect> =
    paymentIds.length
      ? await db()
          .select()
          .from(claimPayrollCashEvent)
          .where(
            and(
              eq(claimPayrollCashEvent.companyId, ctx.companyId),
              eq(claimPayrollCashEvent.payrollId, payrollId),
              inArray(claimPayrollCashEvent.paymentId, paymentIds),
              eq(claimPayrollCashEvent.kind, 'pay')
            )
          )
      : [];
  if (
    sources.length !== ids.length ||
    allocations.length !== ids.length ||
    claims.length !== ids.length
  )
    throw new HrError('Frozen reimbursement sources changed.', 409);
  for (const saved of snapshots) {
    const source = sources.find((s) => s.sourceId === saved.id),
      allocation = allocations.find((a) => a.requestId === saved.id),
      claim = claims.find((c) => c.id === saved.id);
    if (
      !source ||
      !allocation ||
      !claim ||
      source.calculationId !== calculationId ||
      source.sourceVersion !== saved.version ||
      source.personId !== personId ||
      allocation.sourceKind !== 'payroll' ||
      allocation.sourceId !== payrollId ||
      allocation.amountCents !== saved.amountCents ||
      allocation.currency !== saved.currency ||
      claim.personId !== personId ||
      claim.amountCents !== saved.amountCents ||
      claim.currency !== saved.currency ||
      claim.category !== saved.category ||
      claim.policyId !== saved.policyId
    )
      throw new HrError('Frozen reimbursement sources changed.', 409);
    let state: { amountCents?: number; category?: string; policyId?: string };
    try {
      state = JSON.parse(source.snapshotJson);
    } catch {
      throw new HrError('Frozen reimbursement sources changed.', 409);
    }
    if (
      state.amountCents !== saved.amountCents ||
      state.category !== saved.category ||
      state.policyId !== saved.policyId
    )
      throw new HrError('Frozen reimbursement sources changed.', 409);
    if (
      allocation.state === 'reserved' &&
      (claim.status !== 'approved' ||
        claim.paidCents !== 0 ||
        claim.allocatedCents !== saved.amountCents ||
        allocation.evidenceId !== null)
    )
      throw new HrError('Frozen reimbursement sources changed.', 409);
    if (
      allocation.state === 'paid' &&
      (claim.status !== 'paid' ||
        claim.paidCents !== saved.amountCents ||
        claim.allocatedCents !== 0 ||
        !allocation.evidenceId ||
        !payments.some(
          (p) =>
            p.id === allocation.evidenceId &&
            p.payrollId === payrollId &&
            p.personId === personId &&
            p.status === 'posted' &&
            p.kind === 'payroll_payment'
        ) ||
        !cashEvents.some(
          (e) =>
            e.allocationId === allocation.id &&
            e.requestId === saved.id &&
            e.paymentId === allocation.evidenceId &&
            e.amountCents === saved.amountCents
        ))
    )
      throw new HrError('Frozen reimbursement sources changed.', 409);
  }
  return snapshots;
}
