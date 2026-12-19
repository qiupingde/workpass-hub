import { and, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, type AtomicStep } from '@/core/db/atomic';
import { hrAuditLog } from '@/config/db/hr-core-schema';
import {
  hrOperationReceipt,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import { hrPayrollAcknowledgement } from '@/config/db/hr-payroll-settlement-schema';
import type { PayrollSettlementMutationResult } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import { assertPermission, auditLogValues, permissionGuard } from '../core';
import { current, HrError, key, stable } from './shared';

/** Reject corrupt receipts rather than report a mutation as successful. */
function parseReceipt(
  json: string,
  action: string
): PayrollSettlementMutationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new HrError('Payroll receipt requires review.', 409);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new HrError('Payroll receipt requires review.', 409);
  const value = parsed as Record<string, unknown>;
  const validId = (v: unknown): v is string =>
    typeof v === 'string' && v.length > 0 && v.length <= 100;
  const expectedEntity: Record<
    string,
    PayrollSettlementMutationResult['entity']
  > = {
    'payroll-settlement.policy.save': 'policy',
    'payroll-settlement.policy.publish': 'policy',
    'payroll-settlement.draft.create': 'payroll',
    'payroll-settlement.draft.refresh': 'payroll',
    'payroll-settlement.approve': 'payroll',
    'payroll-settlement.approve.internalStaged': 'payroll',
    'payroll-settlement.void': 'payroll',
    'payroll-settlement.voidAndReopen': 'payroll',
    'payroll-settlement.publication.publish': 'publication',
    'payroll-settlement.publication.withdraw': 'publication',
    'payroll-settlement.acknowledge': 'acknowledgement',
  };
  const expected = expectedEntity[action];
  const allowed = new Set([
    'entity',
    'id',
    'version',
    'payrollId',
    'reopenedPayrollId',
  ]);
  if (
    Object.keys(value).length !== allowed.size ||
    Object.keys(value).some((key) => !allowed.has(key)) ||
    !expected ||
    value.entity !== expected ||
    !validId(value.id) ||
    !Number.isSafeInteger(value.version) ||
    (value.version as number) < 1 ||
    (expected === 'policy'
      ? value.payrollId !== null
      : !validId(value.payrollId)) ||
    (expected === 'payroll' && value.id !== value.payrollId) ||
    (action === 'payroll-settlement.voidAndReopen'
      ? !validId(value.reopenedPayrollId) ||
        value.reopenedPayrollId === value.id
      : value.reopenedPayrollId !== null)
  )
    throw new HrError('Payroll receipt requires review.', 409);
  return value as unknown as PayrollSettlementMutationResult;
}

async function accessible(
  ctx: HrContext,
  action: string,
  result: PayrollSettlementMutationResult
) {
  await current(ctx);
  if (action === 'payroll-settlement.acknowledge') {
    if (
      !ctx.personId ||
      !ctx.permissions.includes('self.read') ||
      ctx.selfPayslipEnabled === false
    )
      throw new HrError('Permission denied', 403);
    const [ack] = await db()
      .select()
      .from(hrPayrollAcknowledgement)
      .where(
        and(
          eq(hrPayrollAcknowledgement.companyId, ctx.companyId),
          eq(hrPayrollAcknowledgement.id, result.id),
          eq(hrPayrollAcknowledgement.userId, ctx.userId),
          eq(hrPayrollAcknowledgement.personId, ctx.personId)
        )
      );
    if (!ack) throw new HrError('Payroll receipt not found.', 404);
  } else {
    assertPermission(
      ctx,
      [
        'payroll-settlement.approve',
        'payroll-settlement.approve.internalStaged',
        'payroll-settlement.void',
        'payroll-settlement.voidAndReopen',
      ].includes(action)
        ? 'payroll.approve'
        : 'payroll.write'
    );
    if (result.payrollId) {
      const [p] = await db()
        .select({ id: hrPayroll.id })
        .from(hrPayroll)
        .where(
          and(
            eq(hrPayroll.companyId, ctx.companyId),
            eq(hrPayroll.id, result.payrollId)
          )
        );
      if (!p) throw new HrError('Payroll receipt not found.', 404);
    }
  }
  await current(ctx);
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
  if (!r) return undefined;
  if (
    r.actorId !== ctx.userId ||
    r.action !== `payroll-settlement.${action}` ||
    r.fingerprint !== stable(data)
  )
    throw new HrError(
      'Idempotency key already used for a different request',
      409
    );
  const result = parseReceipt(r.resultJson, r.action);
  await accessible(ctx, r.action, result);
  return result;
}
export async function persist(
  ctx: HrContext,
  action: string,
  data: Record<string, unknown>,
  result: PayrollSettlementMutationResult,
  personId: string,
  build: (q: ReturnType<typeof db>) => AtomicStep[]
) {
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: key.parse(data.idempotencyKey),
        action: `payroll-settlement.${action}`,
        fingerprint: stable(data),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      ...build(q),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll',
          entityId: result.payrollId ?? result.id,
          personId,
          action: `payroll-settlement.${action}`,
          sensitivity: 'finance',
          reason: String(data.reason ?? ''),
          after: result,
        })
      ),
    ]);
  } catch (error) {
    const replay = await previous(ctx, action, data);
    if (replay) return replay;
    throw error;
  }
  return result;
}
export async function receipt(ctx: HrContext, value: unknown) {
  await current(ctx);
  const [r] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, key.parse(value))
      )
    );
  if (
    !r?.action.startsWith('payroll-settlement.') ||
    r.action === 'payroll-settlement.approve.internalStaged'
  )
    throw new HrError('Payroll receipt not found.', 404);
  const result = parseReceipt(r.resultJson, r.action);
  await accessible(ctx, r.action, result);
  return result;
}
