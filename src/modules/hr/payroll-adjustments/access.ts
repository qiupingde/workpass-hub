import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentPublication,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { HrContext } from '@/config/hr/types';

import { employeePayrollCondition } from '../payroll-settlement/access';
import { current, HrError, id } from './shared';

export function caseReadCondition(ctx: HrContext, scope: unknown): SQL {
  if (scope === 'management') {
    if (!ctx.permissions.includes('finance.read'))
      throw new HrError('Permission denied', 403);
    return eq(hrPayrollAdjustment.companyId, ctx.companyId);
  }
  if (scope !== 'mine') throw new HrError('Choose an adjustment read scope.');
  if (
    !ctx.personId ||
    !ctx.permissions.includes('self.read') ||
    ctx.selfPayslipEnabled === false
  )
    throw new HrError('Permission denied', 403);
  return sql`${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.personId}=${ctx.personId} and ${hrPayrollAdjustment.status}='approved' and exists(select 1 from ${hrPayrollAdjustmentPublication} where ${hrPayrollAdjustmentPublication.companyId}=${ctx.companyId} and ${hrPayrollAdjustmentPublication.personId}=${ctx.personId} and ${hrPayrollAdjustmentPublication.caseId}=${hrPayrollAdjustment.id} and ${hrPayrollAdjustmentPublication.calculationId}=${hrPayrollAdjustment.currentCalculationId} and ${hrPayrollAdjustmentPublication.status}='published')`;
}
export async function requireCaseRead(
  ctx: HrContext,
  value: unknown,
  scope: unknown
) {
  await current(ctx);
  const [c] = await db()
    .select()
    .from(hrPayrollAdjustment)
    .where(
      and(
        caseReadCondition(ctx, scope),
        eq(hrPayrollAdjustment.id, id.parse(value))
      )
    );
  if (!c) throw new HrError('Payroll adjustment not found.', 404);
  return { c, management: scope === 'management' };
}
export async function canReadOriginal(
  ctx: HrContext,
  payrollId: string,
  management: boolean
) {
  if (management) return ctx.permissions.includes('finance.read');
  const [p] = await db()
    .select({ id: hrPayroll.id })
    .from(hrPayroll)
    .where(and(employeePayrollCondition(ctx), eq(hrPayroll.id, payrollId)));
  return !!p;
}
export async function canDiscloseSettlement(
  ctx: HrContext,
  lineageId: string,
  originalPayrollId: string,
  management: boolean
) {
  if (management) return ctx.permissions.includes('finance.read');
  const [r] = await db()
    .select({ n: sql<number>`count(*)` })
    .from(hrPayroll)
    .where(
      and(
        employeePayrollCondition(ctx),
        eq(hrPayroll.id, originalPayrollId),
        sql`not exists(select 1 from ${hrPayrollAdjustment} where ${hrPayrollAdjustment.companyId}=${ctx.companyId} and ${hrPayrollAdjustment.lineageId}=${lineageId} and ${hrPayrollAdjustment.status}='approved' and not exists(select 1 from ${hrPayrollAdjustmentPublication} where ${hrPayrollAdjustmentPublication.companyId}=${ctx.companyId} and ${hrPayrollAdjustmentPublication.caseId}=${hrPayrollAdjustment.id} and ${hrPayrollAdjustmentPublication.personId}=${ctx.personId ?? ''} and ${hrPayrollAdjustmentPublication.calculationId}=${hrPayrollAdjustment.currentCalculationId} and ${hrPayrollAdjustmentPublication.status}='published'))`
      )
    );
  return Number(r?.n ?? 0) === 1;
}
