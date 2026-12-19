import {
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard, type AtomicStep } from '@/core/db/atomic';
import {
  hrAssignment,
  hrAuditLog,
  hrCompany,
  hrPerson,
  hrTimeline,
} from '@/config/db/hr-core-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
  hrPayment,
  hrPayroll,
  hrTimesheet,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertPermission,
  auditEvent,
  auditLogValues,
  getContext,
  HrError,
  permissionGuard,
  requirePerson,
  validateAssignment,
} from '../core';
import {
  guardLeaveHttpReplay,
  leaveHttpSessionGuard,
} from '../leave-http-session';
import { Data } from './shared';

export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

export function operationAuditScope(
  ctx: HrContext,
  action: string,
  data: Data,
  resultId: string
) {
  const scopes: { name: string; table: any; where: SQL }[] = [];
  const add = (name: string, table: any, where: SQL) =>
    scopes.push({
      name,
      table,
      where: and(eq(table.companyId, ctx.companyId), where)!,
    });
  if (action.startsWith('time.'))
    add('timesheets', hrTimesheet, eq(hrTimesheet.id, resultId));
  else if (action.startsWith('leave.'))
    add('leaveRequests', hrLeaveRequest, eq(hrLeaveRequest.id, resultId));
  else if (action.startsWith('advance.')) {
    const advanceId =
      action === 'advance.disburse' || action === 'advance.refund'
        ? String(data.id)
        : resultId;
    add('advances', hrAdvance, eq(hrAdvance.id, advanceId));
    if (action === 'advance.disburse' || action === 'advance.refund')
      add('payments', hrPayment, eq(hrPayment.id, resultId));
  } else if (action === 'payroll.allocate') {
    add('payrolls', hrPayroll, eq(hrPayroll.id, String(data.payrollId)));
    add('advances', hrAdvance, eq(hrAdvance.id, String(data.advanceId)));
    add('allocations', hrAllocation, eq(hrAllocation.id, resultId));
  } else if (action === 'payroll.unallocate') {
    add('allocations', hrAllocation, eq(hrAllocation.id, resultId));
    add(
      'payrolls',
      hrPayroll,
      sql`${hrPayroll.id} in (select ${hrAllocation.payrollId} from ${hrAllocation} where ${hrAllocation.id} = ${resultId} and ${hrAllocation.companyId} = ${ctx.companyId})`
    );
    add(
      'advances',
      hrAdvance,
      sql`${hrAdvance.id} in (select ${hrAllocation.advanceId} from ${hrAllocation} where ${hrAllocation.id} = ${resultId} and ${hrAllocation.companyId} = ${ctx.companyId})`
    );
  } else if (action.startsWith('payroll.')) {
    add('payrolls', hrPayroll, eq(hrPayroll.id, resultId));
    add('allocations', hrAllocation, eq(hrAllocation.payrollId, resultId));
    if (action === 'payroll.void')
      add(
        'advances',
        hrAdvance,
        sql`${hrAdvance.id} in (select ${hrAllocation.advanceId} from ${hrAllocation} where ${hrAllocation.payrollId} = ${resultId} and ${hrAllocation.companyId} = ${ctx.companyId})`
      );
  } else if (action === 'payment.create') {
    add('payrolls', hrPayroll, eq(hrPayroll.id, String(data.payrollId)));
    add('payments', hrPayment, eq(hrPayment.id, resultId));
  } else if (action === 'payment.reverse') {
    add(
      'payments',
      hrPayment,
      inArray(hrPayment.id, [String(data.id), resultId])
    );
    add(
      'payrolls',
      hrPayroll,
      sql`${hrPayroll.id} in (select ${hrPayment.payrollId} from ${hrPayment} where ${hrPayment.id} = ${String(data.id)} and ${hrPayment.companyId} = ${ctx.companyId})`
    );
    add(
      'advances',
      hrAdvance,
      sql`${hrAdvance.id} in (select ${hrPayment.advanceId} from ${hrPayment} where ${hrPayment.id} = ${String(data.id)} and ${hrPayment.companyId} = ${ctx.companyId})`
    );
  }
  if (!scopes.length) throw new Error('Operation has no audit scope');
  const snapshot = sql`json_object(${sql.join(
    scopes.flatMap(({ name, table, where }) => {
      const fields = Object.entries(getTableColumns(table)).flatMap(
        ([key, column]) => [sql.raw(`'${key}'`), sql`${column}`]
      );
      return [
        sql.raw(`'${name}'`),
        sql`json((select coalesce(json_group_array(json_object(${sql.join(fields, sql`, `)})), '[]') from ${table} where ${where}))`,
      ];
    }),
    sql`, `
  )})`;
  const people = scopes.map(
    ({ table, where }) =>
      sql`(select ${table.personId} from ${table} where ${where} limit 1)`
  );
  return {
    snapshot,
    personId: sql`coalesce(${sql.join(people, sql`, `)}, null)`,
    entityType: action.startsWith('leave.')
      ? 'leave'
      : action.startsWith('time.')
        ? 'timesheet'
        : action === 'payroll.allocate' || action === 'payroll.unallocate'
          ? 'allocation'
          : action.startsWith('advance.') &&
              !['advance.disburse', 'advance.refund'].includes(action)
            ? 'advance'
            : action.startsWith('payroll.')
              ? 'payroll'
              : 'payment',
  };
}

export async function previousOperation(
  ctx: HrContext,
  action: string,
  data: Data
) {
  const key =
    typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined;
  const fingerprint = stable(data);
  if (!key) return undefined;
  const [receipt] = await db()
    .select()
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.requestKey, key)
      )
    );
  if (!receipt) return undefined;
  if (
    receipt.actorId !== ctx.userId ||
    receipt.action !== action ||
    receipt.fingerprint !== fingerprint
  )
    throw new Error('Idempotency key already used for a different request');
  const fresh = await getContext(ctx.userId, ctx.companyId);
  if (
    fresh.membershipId !== ctx.membershipId ||
    fresh.role !== ctx.role ||
    fresh.personId !== ctx.personId
  )
    throw new HrError('Membership changed. Reload and try again.', 403);
  if (action.startsWith('leave.')) await guardLeaveHttpReplay(ctx);
  return JSON.parse(receipt.resultJson) as { id: string };
}

export async function write(
  ctx: HrContext,
  action: string,
  data: Data,
  result: { id: string },
  build: (q: any) => AtomicStep[]
) {
  const key =
    typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined;
  const fingerprint = stable(data);
  const prior = await previousOperation(ctx, action, data);
  if (prior) return prior;
  const adjustmentPlan = await (
    await import('../payroll-adjustments/financial')
  ).prepareLegacyAdjustmentWrite(ctx, action, data, result.id);
  const payrollPlan = await (
    await import('../payroll-settlement/period')
  ).prepareLegacyPayrollWrite(ctx, action, data, result.id);
  const auditId = getUuid();
  const audit = operationAuditScope(ctx, action, data, result.id);
  const auditReason = String(
    data.changeReason || data.reason || data.ruleReviewNote || ''
  );
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      action.startsWith('leave.') && leaveHttpSessionGuard(ctx),
      key &&
        q.insert(hrOperationReceipt).values({
          id: getUuid(),
          companyId: ctx.companyId,
          actorId: ctx.userId,
          requestKey: key,
          action,
          fingerprint,
          resultJson: JSON.stringify(result),
          createdAt: Date.now(),
        }),
      q.insert(hrAuditLog).values({
        ...auditLogValues(ctx, {
          entityType: audit.entityType,
          entityId: result.id,
          action,
          reason: auditReason,
          sensitivity: action.startsWith('leave.')
            ? 'leave'
            : action.startsWith('time.')
              ? 'time'
              : 'finance',
        }),
        id: auditId,
        beforeJson: audit.snapshot,
      }),
      ...(adjustmentPlan?.before() ?? []),
      ...(payrollPlan?.before(q) ?? []),
      ...build(q),
      ...(payrollPlan?.after(q) ?? []),
      ...(adjustmentPlan?.after(q) ?? []),
      q
        .update(hrAuditLog)
        .set({ afterJson: audit.snapshot, personId: audit.personId })
        .where(eq(hrAuditLog.id, auditId)),
    ]);
  } catch (error) {
    const committed = await previousOperation(ctx, action, data);
    if (committed) return committed;
    throw error;
  }
  return result;
}

/** Used only to avoid consuming authorization twice; write() still verifies the fingerprint. */
export async function hasOperationReceipt(ctx: HrContext, requestKey: unknown) {
  if (typeof requestKey !== 'string') return false;
  const [r] = await db()
    .select({ id: hrOperationReceipt.id })
    .from(hrOperationReceipt)
    .where(
      and(
        eq(hrOperationReceipt.companyId, ctx.companyId),
        eq(hrOperationReceipt.actorId, ctx.userId),
        eq(hrOperationReceipt.requestKey, requestKey)
      )
    );
  return !!r;
}
