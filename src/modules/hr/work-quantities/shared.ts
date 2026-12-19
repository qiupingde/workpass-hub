import { createHash } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrWorkAdjustmentPolicy,
  hrWorkAllowancePolicy,
  hrWorkQuantityStatement,
} from '@/config/db/hr-work-quantity-schema';
import type { HrContext } from '@/config/hr/types';
import type { WorkQuantityPolicyKind } from '@/config/hr/work-quantities';

import { assertPermission, HrError } from '../core';
import { current } from '../leave-management/shared';
import { stable } from '../operations/write';

export { current, HrError };
export const id = z.string().min(1).max(100),
  version = z.number().int().positive(),
  key = z.string().min(8).max(120),
  reason = z.string().trim().min(1).max(1000),
  date = z.iso
    .date()
    .refine(
      (v) => v >= '2000-01-01' && v <= '2199-12-31',
      'Quantity date is outside the supported range.'
    );
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export const limits = {
  maxPeriodDays: 31,
  maxSources: 1000,
  maxLines: 2000,
  maxSteps: 5,
  maxExamples: 8,
  maxPageSize: 50,
};
export const periodInput = z
  .object({
    personId: id,
    startOn: date,
    endOn: date,
    mode: z.enum(['all', 'allowance_only']).optional(),
  })
  .strict()
  .refine((v) => {
    const n =
      (Date.parse(v.endOn + 'T00:00:00Z') -
        Date.parse(v.startOn + 'T00:00:00Z')) /
      86400000;
    return n >= 0 && n < limits.maxPeriodDays;
  }, 'A quantity period must contain 1 to 31 dates.');
/** Old snapshots retain the all-purpose default without adding fields to their fingerprint. */
export function statementMode(
  row: Pick<StatementRow, 'sourceJson'>
): 'all' | 'allowance_only' {
  return z
    .enum(['all', 'allowance_only'])
    .parse(JSON.parse(row.sourceJson).mode ?? 'all');
}
export const hash = (v: unknown) =>
  createHash('sha256').update(stable(v)).digest('hex');
export const canManage = (ctx: HrContext) =>
  ctx.permissions.includes('work_quantities.manage');
export async function manager(ctx: HrContext) {
  await current(ctx);
  assertPermission(ctx, 'work_quantities.manage');
}
export const policyTable = (kind: WorkQuantityPolicyKind) =>
  kind === 'adjustment' ? hrWorkAdjustmentPolicy : hrWorkAllowancePolicy;
export type PolicyRow = typeof hrWorkAdjustmentPolicy.$inferSelect;
export type StatementRow = typeof hrWorkQuantityStatement.$inferSelect;
export const CHANGED =
  'Quantity inputs or sources changed. Recalculate before continuing.';
export const quantityGuard = (
  ctx: HrContext,
  condition: SQL,
  message = CHANGED
) =>
  guard({
    table: hrCompany,
    column: 'uen',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message,
  });
export const statementGuard = (
  ctx: HrContext,
  row: StatementRow,
  status = row.status
) =>
  quantityGuard(
    ctx,
    sql`exists(select 1 from ${hrWorkQuantityStatement} where ${hrWorkQuantityStatement.companyId}=${ctx.companyId} and ${hrWorkQuantityStatement.id}=${row.id} and ${hrWorkQuantityStatement.version}=${row.version} and ${hrWorkQuantityStatement.status}=${status})`
  );
export async function companyTimezone(ctx: HrContext) {
  const [c] = await db()
    .select({ timezone: hrCompany.timezone })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (!c) throw new HrError('Company access denied', 403);
  return c.timezone as string;
}
export async function policyRow(
  ctx: HrContext,
  kind: WorkQuantityPolicyKind,
  value: unknown
): Promise<PolicyRow> {
  const table = policyTable(kind),
    [row] = await db()
      .select()
      .from(table)
      .where(
        and(eq(table.companyId, ctx.companyId), eq(table.id, id.parse(value)))
      );
  if (!row) throw new HrError('Quantity policy not found.', 404);
  return row;
}
export function calendarDates(start: string, end: string) {
  const from = Date.parse(start + 'T00:00:00Z'),
    to = Date.parse(end + 'T00:00:00Z');
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    to < from ||
    to - from > 32 * 86400000
  )
    throw new HrError('Invalid quantity date range.');
  const result: string[] = [];
  for (let at = from; at <= to; at += 86400000)
    result.push(new Date(at).toISOString().slice(0, 10));
  return result;
}
