import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import {
  hrPayrollAdjustment,
  hrPayrollAdjustmentCalculation,
  hrPayrollLineage,
} from '@/config/db/hr-payroll-adjustment-schema';
import type { PayrollWindowPeriod } from '@/config/hr/payroll-windows';
import type { HrContext } from '@/config/hr/types';

import { current, HrError, type PayrollRow } from './shared';

export const affectedPayroll = sql`(${hrPayroll.adjustmentCaseId} is not null or exists(select 1 from ${hrPayrollLineage} where ${hrPayrollLineage.companyId}=${hrPayroll.companyId} and ${hrPayrollLineage.originalPayrollId}=${hrPayroll.id}))`;
export function requireSettlementRepresentation(value: unknown) {
  if (
    value !== undefined &&
    value !== null &&
    value !== '' &&
    value !== 'adjustments_v3' &&
    value !== 'published_financial_v4'
  )
    throw new HrError('Unsupported settlement representation.', 400);
}
/** Legacy employee DTOs cannot express withheld or historical-only values safely. */
export function requireEmployeeFinancialV4(
  scope: unknown,
  representation: unknown
) {
  if (scope === 'mine' && representation !== 'published_financial_v4')
    throw Object.assign(
      new HrError('Update your client to view payroll details.', 409),
      { reasonCode: 'payroll_upgrade_required' }
    );
  if (scope === 'management' && representation === 'published_financial_v4')
    throw new HrError('Unsupported settlement representation.', 400);
}
export function upgrade() {
  throw Object.assign(
    new HrError(
      'This payroll settlement requires a client that supports payroll adjustments.',
      409
    ),
    { reasonCode: 'payroll_upgrade_required' }
  );
}
export async function requireV3Collection(
  ctx: HrContext,
  where: SQL,
  value: unknown
) {
  requireSettlementRepresentation(value);
  if (value === 'adjustments_v3') return;
  const [r] = await db()
    .select({ id: hrPayroll.id })
    .from(hrPayroll)
    .where(and(where, affectedPayroll))
    .limit(1);
  await current(ctx);
  if (r) upgrade();
}
export async function requireV3Payroll(
  ctx: HrContext,
  payroll: PayrollRow,
  value: unknown
) {
  return requireV3Collection(
    ctx,
    and(eq(hrPayroll.companyId, ctx.companyId), eq(hrPayroll.id, payroll.id))!,
    value
  );
}
export async function adjustmentPayablePeriod(
  ctx: HrContext,
  p: PayrollRow
): Promise<PayrollWindowPeriod | null> {
  if (!p.adjustmentCaseId) return null;
  const [c] = await db()
    .select({
      case: hrPayrollAdjustment,
      calculation: hrPayrollAdjustmentCalculation,
    })
    .from(hrPayrollAdjustment)
    .innerJoin(
      hrPayrollAdjustmentCalculation,
      and(
        eq(
          hrPayrollAdjustmentCalculation.id,
          hrPayrollAdjustment.currentCalculationId
        ),
        eq(hrPayrollAdjustmentCalculation.companyId, ctx.companyId)
      )
    )
    .where(
      and(
        eq(hrPayrollAdjustment.companyId, ctx.companyId),
        eq(hrPayrollAdjustment.id, p.adjustmentCaseId),
        eq(hrPayrollAdjustment.personId, p.personId),
        eq(hrPayrollAdjustment.status, 'approved')
      )
    );
  if (!c) throw new HrError('Payroll adjustment payable is unavailable.', 409);
  const original = JSON.parse(c.calculation.resultJson).original
    .period as PayrollWindowPeriod;
  return {
    ...original,
    kind: 'adjustment_payable',
    windowId: null,
    postingMonth: c.case.postingMonth,
    scheduledPayOn: c.case.scheduledPayOn,
    fixedAllowancePosting: null,
  };
}
