import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrWorkQuantityStatement } from '@/config/db/hr-work-quantity-schema';
import type { HrContext } from '@/config/hr/types';

import { attendanceScopeCondition } from '../attendance/access';
import { canManage, current, HrError, id, type StatementRow } from './shared';

export function statementReadCondition(ctx: HrContext): SQL {
  if (canManage(ctx))
    return sql`${hrWorkQuantityStatement.companyId}=${ctx.companyId}`;
  const own =
    ctx.personId && ctx.permissions.includes('self.read')
      ? sql`${hrWorkQuantityStatement.personId}=${ctx.personId}`
      : sql`0`;
  const scope =
    ctx.role === 'foreman'
      ? sql`not exists(select 1 from json_each(${hrWorkQuantityStatement.scopeJson}) quantity_scope where not (case when json_extract(quantity_scope.value,'$.siteId') is null then ${attendanceScopeCondition(ctx, sql`${hrWorkQuantityStatement.personId}`, sql`json_extract(quantity_scope.value,'$.date')`)} else ${attendanceScopeCondition(ctx, sql`${hrWorkQuantityStatement.personId}`, sql`json_extract(quantity_scope.value,'$.date')`, sql`json_extract(quantity_scope.value,'$.siteId')`)} end))`
      : sql`0`;
  return sql`${hrWorkQuantityStatement.companyId}=${ctx.companyId} and ${hrWorkQuantityStatement.confirmedAt} is not null and (${own} or (${scope} and json_array_length(${hrWorkQuantityStatement.scopeJson})>0))`;
}
export async function statementRow(
  ctx: HrContext,
  value: unknown
): Promise<StatementRow> {
  await current(ctx);
  if (
    !canManage(ctx) &&
    !['employee', 'foreman'].includes(ctx.role) &&
    !ctx.personId
  )
    throw new HrError('Quantity statement not found.', 404);
  const [row] = await db()
    .select()
    .from(hrWorkQuantityStatement)
    .where(
      and(
        eq(hrWorkQuantityStatement.id, id.parse(value)),
        statementReadCondition(ctx)
      )
    );
  if (!row) throw new HrError('Quantity statement not found.', 404);
  return row;
}
export async function receiptAccess(
  ctx: HrContext,
  action: string,
  entityId: string
) {
  if (action.startsWith('statement.')) {
    await statementRow(ctx, entityId);
    return;
  }
  await current(ctx);
  if (!canManage(ctx))
    throw new HrError(
      'Quantity receipt is not available in your current scope.',
      403
    );
}
