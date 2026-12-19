import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrCompany } from '@/config/db/hr-core-schema';
import { hrOperationReceipt } from '@/config/db/hr-operations-schema';
import { hrPayrollClaimSetting as setting } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';
import { getUuid } from '@/lib/hash';

import {
  assertCurrentContext,
  assertPermission,
  auditLogValues,
  HrError,
  permissionGuard,
} from '../core';
import { previousOperation, stable } from '../operations/write';

const action = 'payrollClaim.settings';
export class PayrollClaimDisabledError extends HrError {
  constructor() {
    super(
      'Payroll reimbursement sources are not enabled for this payroll.',
      409
    );
  }
}
const schema = z
  .object({
    enabled: z.boolean(),
    version: z.number().int().min(0),
    reason: z.string().trim().min(1).max(500),
    idempotencyKey: z.string().min(8).max(120),
  })
  .strict();

/** Snapshot plus guard must accompany every transaction using this capability. */
export async function capturePayrollClaimSetting(companyId: string) {
  const [row] = await db()
    .select()
    .from(setting)
    .where(eq(setting.companyId, companyId));
  const enabled = row?.enabled === true;
  const version = row?.version ?? 0;
  const condition = row
    ? sql`exists(select 1 from ${setting} where ${setting.companyId}=${companyId} and ${setting.version}=${version} and ${setting.enabled}=${enabled ? 1 : 0})`
    : sql`not exists(select 1 from ${setting} where ${setting.companyId}=${companyId})`;
  return {
    enabled,
    version,
    guard: guard({
      table: hrCompany,
      column: 'cpfNumber',
      where: eq(hrCompany.id, companyId),
      require: condition,
      message: 'Payroll reimbursement settings changed.',
    }),
  };
}

async function authorize(ctx: HrContext) {
  await assertCurrentContext(ctx);
  if (ctx.role !== 'admin')
    throw new HrError('Administrator access is required.', 403);
  assertPermission(ctx, 'tenant.roles.manage');
}

export async function readPayrollClaimSetting(ctx: HrContext) {
  await authorize(ctx);
  const current = await capturePayrollClaimSetting(ctx.companyId);
  await authorize(ctx);
  return {
    enabled: current.enabled,
    version: current.version,
    platformEnabled: process.env.HR_PAYROLL_CLAIM_SOURCES_ENABLED === 'true',
  };
}

/** Authorized company setting; consumer transactions must include its guard. */
export async function savePayrollClaimSetting(ctx: HrContext, raw: unknown) {
  await authorize(ctx);
  const input = schema.parse(raw);
  const prior = await previousOperation(ctx, action, input);
  if (prior) {
    await authorize(ctx);
    return prior;
  }
  const current = await capturePayrollClaimSetting(ctx.companyId);
  if (current.version !== input.version) {
    const replay = await previousOperation(ctx, action, input);
    if (replay) {
      await authorize(ctx);
      return replay;
    }
    throw new HrError('Payroll reimbursement settings changed.', 409);
  }
  if (current.version && current.enabled === input.enabled)
    throw new HrError(
      'Payroll reimbursement settings are already in this state.',
      409
    );
  const result = { id: ctx.companyId };
  try {
    await atomic((q) => [
      permissionGuard(ctx),
      current.guard,
      q.insert(hrOperationReceipt).values({
        id: getUuid(),
        companyId: ctx.companyId,
        actorId: ctx.userId,
        requestKey: input.idempotencyKey,
        action,
        fingerprint: stable(input),
        resultJson: JSON.stringify(result),
        createdAt: Date.now(),
      }),
      current.version === 0
        ? q.insert(setting).values({
            companyId: ctx.companyId,
            enabled: input.enabled,
            version: 1,
            updatedAt: Date.now(),
            updatedBy: ctx.userId,
          })
        : q
            .update(setting)
            .set({
              enabled: input.enabled,
              version: sql`${setting.version}+1`,
              updatedAt: Date.now(),
              updatedBy: ctx.userId,
            })
            .where(
              and(
                eq(setting.companyId, ctx.companyId),
                eq(setting.version, current.version)
              )
            ),
      q.insert(hrAuditLog).values(
        auditLogValues(ctx, {
          entityType: 'payroll_claim_setting',
          entityId: ctx.companyId,
          action,
          reason: input.reason,
          before: { enabled: current.enabled, version: current.version },
          after: { enabled: input.enabled, version: current.version + 1 },
          sensitivity: 'finance',
        })
      ),
    ]);
  } catch (error) {
    const replay = await previousOperation(ctx, action, input);
    if (!replay) throw error;
    await authorize(ctx);
    return replay;
  }
  return result;
}
