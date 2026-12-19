import { and, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  claimAudit,
  claimOutbox,
  claimPaymentAllocation,
  claimPayrollCashEvent,
  claimRequest,
} from '@/config/db/hr-claim-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertCurrentContext, permissionGuard } from '../core';
import { capturePayrollClaimSetting } from './claim-tenant-setting';
import { HrError, payrollGuard, setCondition } from './shared';

type Payroll = typeof hrPayroll.$inferSelect;
/** Prepare a full cash payment or reversal; every guard and step belongs to the cash transaction. */
export async function prepareClaimPayrollCash(
  ctx: HrContext,
  payroll: Payroll,
  amountCents: number,
  paymentId: string,
  phase: 'pay' | 'reverse',
  reason = '',
  cashEntryId = paymentId,
  mode: 'manual' | 'bank_reserved' | 'bank_release' = 'manual'
) {
  const sources: Array<typeof hrPayrollSourceClaim.$inferSelect> = await db()
    .select()
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.companyId, ctx.companyId),
        eq(hrPayrollSourceClaim.payrollId, payroll.id),
        eq(hrPayrollSourceClaim.sourceKind, 'expense_claim'),
        eq(hrPayrollSourceClaim.status, 'active')
      )
    );
  const allocations: Array<typeof claimPaymentAllocation.$inferSelect> =
    await db()
      .select()
      .from(claimPaymentAllocation)
      .where(
        and(
          eq(claimPaymentAllocation.companyId, ctx.companyId),
          eq(claimPaymentAllocation.sourceKind, 'payroll'),
          eq(claimPaymentAllocation.sourceId, payroll.id),
          sql`${claimPaymentAllocation.state} in ('reserved','paid')`
        )
      );
  if (!sources.length && !allocations.length) return null;
  await assertCurrentContext(ctx);
  if (
    phase === 'pay' &&
    mode === 'manual' &&
    process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED !== 'true'
  )
    throw new HrError('Payroll reimbursement payment is disabled.', 409);
  const claimSetting =
    phase === 'pay' && mode === 'manual'
      ? await capturePayrollClaimSetting(ctx.companyId)
      : null;
  if (claimSetting && !claimSetting.enabled)
    throw new HrError('Payroll reimbursement payment is disabled.', 409);
  if (
    ctx.role !== 'finance' ||
    !ctx.permissions.includes('finance.read') ||
    !ctx.permissions.includes('payment.write')
  )
    throw new HrError(
      'Finance authorization is required for reimbursement payment.',
      403
    );
  const ids = sources.map((s) => s.sourceId);
  if (
    sources.length < 1 ||
    sources.length > 5 ||
    allocations.length !== sources.length ||
    new Set(ids).size !== ids.length ||
    new Set(allocations.map((a) => a.requestId)).size !== allocations.length
  )
    throw new HrError(
      'Reimbursement source requires manual investigation.',
      409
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
  const net =
    payroll.grossCents - payroll.otherDeductionsCents - payroll.allocatedCents;
  const total = allocations.reduce((n, a) => n + a.amountCents, 0);
  if (
    claims.length !== sources.length ||
    net < total ||
    amountCents !== net ||
    payroll.status !== 'approved' ||
    payroll.bankReservedCents !==
      (phase === 'pay' && mode !== 'manual' ? amountCents : 0)
  )
    throw new HrError(
      'Only a single full payroll payment can settle these reimbursement claims.',
      409
    );
  const pairs = sources.map((source) => {
    const allocation = allocations.find((a) => a.requestId === source.sourceId),
      claim = claims.find((c) => c.id === source.sourceId);
    const sourceAmount = Number(
      (JSON.parse(source.snapshotJson) as { amountCents: number }).amountCents
    );
    if (
      !allocation ||
      !claim ||
      claim.personId !== payroll.personId ||
      claim.currency !== 'SGD' ||
      allocation.currency !== 'SGD' ||
      allocation.amountCents !== sourceAmount ||
      allocation.amountCents !== claim.amountCents
    )
      throw new HrError('Reimbursement allocation changed.', 409);
    if (
      phase === 'pay' &&
      (payroll.paidCents !== 0 ||
        allocation.state !== 'reserved' ||
        claim.status !== 'approved' ||
        claim.paidCents !== 0 ||
        claim.allocatedCents !== allocation.amountCents)
    )
      throw new HrError('Reimbursement allocation changed.', 409);
    if (
      phase === 'reverse' &&
      (payroll.paidCents !== net ||
        allocation.state !== 'paid' ||
        allocation.evidenceId !== paymentId ||
        claim.status !== 'paid' ||
        claim.paidCents !== allocation.amountCents ||
        claim.allocatedCents !== 0)
    )
      throw new HrError(
        'Reimbursement payment cannot be reversed independently.',
        409
      );
    return { allocation, claim };
  });
  const now = Date.now(),
    action =
      phase === 'pay' ? 'payment.payroll.confirm' : 'payment.payroll.reverse';
  return {
    guards: () => [
      permissionGuard(ctx),
      ...(claimSetting ? [claimSetting.guard] : []),
      payrollGuard(
        ctx,
        setCondition(
          hrPayrollSourceClaim,
          sql`${hrPayrollSourceClaim.companyId}=${ctx.companyId} and ${hrPayrollSourceClaim.payrollId}=${payroll.id} and ${hrPayrollSourceClaim.sourceKind}='expense_claim' and ${hrPayrollSourceClaim.status}='active'`,
          sources,
          ['id', 'sourceId', 'sourceVersion', 'snapshotJson', 'status']
        )
      ),
      payrollGuard(
        ctx,
        setCondition(
          claimPaymentAllocation,
          sql`${claimPaymentAllocation.companyId}=${ctx.companyId} and ${claimPaymentAllocation.sourceKind}='payroll' and ${claimPaymentAllocation.sourceId}=${payroll.id} and ${claimPaymentAllocation.state} in ('reserved','paid')`,
          allocations,
          ['id', 'version', 'requestId', 'amountCents', 'state', 'evidenceId']
        )
      ),
      payrollGuard(
        ctx,
        setCondition(
          claimRequest,
          sql`${claimRequest.companyId}=${ctx.companyId} and ${claimRequest.id} in(select value from json_each(${JSON.stringify(ids)}))`,
          claims,
          [
            'id',
            'version',
            'personId',
            'currency',
            'amountCents',
            'status',
            'paidCents',
            'allocatedCents',
          ]
        )
      ),
    ],
    steps: (q: any) =>
      pairs.flatMap(({ allocation, claim }) => {
        const nextVersion = claim.version + 1;
        return [
          q
            .update(claimRequest)
            .set({
              paidCents: phase === 'pay' ? allocation.amountCents : 0,
              allocatedCents: phase === 'pay' ? 0 : allocation.amountCents,
              status: phase === 'pay' ? 'paid' : 'approved',
              version: nextVersion,
              updatedAt: now,
            })
            .where(
              and(
                eq(claimRequest.companyId, ctx.companyId),
                eq(claimRequest.id, claim.id)
              )
            ),
          q
            .update(claimPaymentAllocation)
            .set({
              state: phase === 'pay' ? 'paid' : 'reserved',
              evidenceId: phase === 'pay' ? paymentId : null,
              version: allocation.version + 1,
            })
            .where(
              and(
                eq(claimPaymentAllocation.companyId, ctx.companyId),
                eq(claimPaymentAllocation.id, allocation.id)
              )
            ),
          q.insert(claimPayrollCashEvent).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: claim.id,
            allocationId: allocation.id,
            payrollId: payroll.id,
            paymentId,
            cashEntryId,
            kind: phase,
            amountCents: allocation.amountCents,
            actorId: ctx.userId,
            reason: phase === 'pay' ? 'Full payroll payment recorded' : reason,
            createdAt: now,
          }),
          q.insert(claimAudit).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: claim.id,
            actorUserId: ctx.userId,
            action,
            version: nextVersion,
            reason: phase === 'pay' ? 'Full payroll payment recorded' : reason,
            createdAt: now,
          }),
          q.insert(claimOutbox).values({
            id: getUuid(),
            companyId: ctx.companyId,
            requestId: claim.id,
            eventKey: `claim:${claim.id}:${nextVersion}:${action}`,
            kind: action,
            createdAt: now,
          }),
        ];
      }),
  };
}
