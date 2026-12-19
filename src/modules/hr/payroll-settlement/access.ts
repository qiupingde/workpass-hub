import { and, eq, sql, type SQL } from 'drizzle-orm';

import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollPublication } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';

import { payrollSnapshot } from './read-model';
import {
  canReadManagement,
  current,
  HrError,
  payrollRow,
  type PayrollRow,
} from './shared';

/** Shared by all old/new employee list, exact and HTML paths; no role-name shortcut. */
export function employeePayrollCondition(ctx: HrContext): SQL {
  if (
    !ctx.personId ||
    !ctx.permissions.includes('self.read') ||
    ctx.selfPayslipEnabled === false
  )
    return sql`0`;
  return and(
    eq(hrPayroll.companyId, ctx.companyId),
    eq(hrPayroll.personId, ctx.personId),
    sql`${hrPayroll.adjustmentCaseId} is null and ((${hrPayroll.mode}='legacy_manual' and ${hrPayroll.status}='approved') or (${hrPayroll.mode}='source' and ${hrPayroll.status} in ('approved','void') and exists(select 1 from ${hrPayrollPublication} where ${hrPayrollPublication.companyId}=${ctx.companyId} and ${hrPayrollPublication.payrollId}=${hrPayroll.id} and ${hrPayrollPublication.personId}=${ctx.personId} and ${hrPayrollPublication.calculationId}=${hrPayroll.currentCalculationId} and ${hrPayrollPublication.status}='published')))`
  )!;
}
export async function requirePayrollRead(
  ctx: HrContext,
  value: unknown,
  scope: unknown
): Promise<{ payroll: PayrollRow; management: boolean }> {
  await current(ctx);
  if (scope !== 'mine' && scope !== 'management')
    throw new HrError('Choose a payroll read scope.');
  const management = scope === 'management';
  if (management && !canReadManagement(ctx))
    throw new HrError('Permission denied', 403);
  if (
    !management &&
    (!ctx.personId ||
      !ctx.permissions.includes('self.read') ||
      ctx.selfPayslipEnabled === false)
  )
    throw new HrError('Permission denied', 403);
  const payroll = await payrollRow(ctx, value);
  if (!management) {
    const { db } = await import('@/core/db');
    const [visible] = await db()
      .select({ id: hrPayroll.id })
      .from(hrPayroll)
      .where(and(employeePayrollCondition(ctx), eq(hrPayroll.id, payroll.id)));
    if (!visible) throw new HrError('Payroll record not found.', 404);
  }
  payrollSnapshot(payroll);
  return { payroll, management };
}
