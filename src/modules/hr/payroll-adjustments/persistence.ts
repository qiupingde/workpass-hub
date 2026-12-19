import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog, hrMembership } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import { hrPayrollAdjustmentAcknowledgement } from '@/config/db/hr-payroll-adjustment-schema';
import type { PayrollAdjustmentMutationResult } from '@/config/hr/payroll-adjustments';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission, auditLogValues, permissionGuard } from '../core';
import { current, HrError, key, payrollGuard, stable } from './shared';

async function accessible(
  ctx: HrContext,
  action: string,
  result: PayrollAdjustmentMutationResult
) {
  await current(ctx);
  if (action === 'payroll-adjustment.acknowledge') {
    assertPermission(ctx, 'self.read');
    if (ctx.selfPayslipEnabled === false)
      throw new HrError('Permission denied', 403);
    const [a] = await db()
      .select()
      .from(hrPayrollAdjustmentAcknowledgement)
      .where(
        and(
          eq(hrPayrollAdjustmentAcknowledgement.companyId, ctx.companyId),
          eq(hrPayrollAdjustmentAcknowledgement.id, result.id),
          eq(hrPayrollAdjustmentAcknowledgement.userId, ctx.userId),
          eq(hrPayrollAdjustmentAcknowledgement.membershipId, ctx.membershipId),
          eq(hrPayrollAdjustmentAcknowledgement.personId, ctx.personId ?? '')
        )
      );
    if (!a) throw new HrError('Payroll adjustment receipt not found.', 404);
  } else if (
    action === 'payroll-adjustment.leaveSource.publication.publish' ||
    action === 'payroll-adjustment.leaveSource.publication.withdraw' ||
    action === 'payroll-adjustment.leaveSource.month.propose' ||
    action === 'payroll-adjustment.leaveSource.month.cancel' ||
    action === 'payroll-adjustment.leaveSource.monthRevocation.propose' ||
    action === 'payroll-adjustment.leaveSource.monthRevocation.cancel'
  ) {
    // Match both permissions required by the original disclosure command.
    assertPermission(ctx, 'payroll.write');
    assertPermission(ctx, 'finance.read');
  } else if (
    action === 'payroll-adjustment.leaveSource.month.approve' ||
    action === 'payroll-adjustment.leaveSource.monthRevocation.approve'
  ) {
    assertPermission(ctx, 'payroll.approve');
    assertPermission(ctx, 'payroll.write');
    assertPermission(ctx, 'finance.read');
  } else
    assertPermission(
      ctx,
      action === 'payroll-adjustment.approve' ||
        action === 'payroll-adjustment.leaveSource.approve'
        ? 'payroll.approve'
        : action.startsWith('payroll-adjustment.cashReturn.')
          ? 'payment.write'
          : 'payroll.write'
    );
}
export async function previous(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>
) {
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key.parse(data.idempotencyKey))
      )
    );
  if (!r) return;
  if (
    r.actorId !== ctx.userId ||
    r.action !== `payroll-adjustment.${action}` ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = JSON.parse(r.resultJson) as PayrollAdjustmentMutationResult;
  await accessible(ctx, r.action, result);
  return result;
}
export async function receipt(ctx: HrContext, requestKey: unknown) {
  await current(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, key.parse(requestKey))
      )
    );
  if (!r?.action.startsWith('payroll-adjustment.'))
    throw new HrError('Payroll adjustment receipt not found.', 404);
  const result = JSON.parse(r.resultJson) as PayrollAdjustmentMutationResult;
  await accessible(ctx, r.action, result);
  return result;
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: PayrollAdjustmentMutationResult,
  personId: string,
  build: (q: ReturnType<typeof db>) => AtomicStep[]
) {
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      payrollGuard(
        ctx,
        sql`exists(select 1 from ${hrMembership} where ${hrMembership.id}=${ctx.membershipId} and ${hrMembership.userId}=${ctx.userId} and ${hrMembership.companyId}=${ctx.companyId} and ${hrMembership.active}=1 and ${hrMembership.role}=${ctx.role} and ${hrMembership.personId} is ${ctx.personId ?? null})`,
        'Membership changed. Reload and try again.'
      ),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key.parse(data.idempotencyKey),
        action: `payroll-adjustment.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll_adjustment',
          entityId: result.caseId,
          personId,
          action: `payroll-adjustment.${action}`,
          sensitivity: 'finance',
          reason: String(data.reason ?? ''),
          after: result,
        })
      ),
    ]);
  } catch (e) {
    const replay = await previous(ctx, action, data);
    if (replay) return replay;
    throw e;
  }
  return result;
}
