import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrLeaveSegment } from '@/config/db/hr-leave-management-schema';
import { hrLeaveRequest } from '@/config/db/hr-leave-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { payrollClaimRangeClear } from '../operations/time-adoption';
import { payrollCoverageRangeClear } from '../payroll-windows/protection';

export const LEAVE_PAYROLL_FROZEN =
  'Approved payroll must be resolved before approving or revoking leave in its adopted dates.';
/** Correlated to a caller's request; checks every natural segment date,
 * including dates outside the parent business range and its payroll window. */
export function payrollLeaveActualDatesClear(
  ctx: HrContext,
  personId: SQL,
  requestId: SQL
) {
  return sql`not exists(select 1 from ${hrLeaveSegment} leave_actual where leave_actual.company_id=${ctx.companyId} and leave_actual.request_id=${requestId} and (
    not (${payrollCoverageRangeClear(ctx, personId, sql`leave_actual.date`, sql`leave_actual.date`)})
    or not (${payrollClaimRangeClear(ctx, personId, sql`leave_actual.date`, sql`leave_actual.date`)})))`;
}
export function leavePayrollClear(ctx: HrContext, requestId: string) {
  return sql`not exists(select 1 from ${hrLeaveRequest} where ${hrLeaveRequest.companyId}=${ctx.companyId} and ${hrLeaveRequest.id}=${requestId} and (
    not (${payrollCoverageRangeClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.startOn}`, sql`${hrLeaveRequest.endOn}`)})
    or not (${payrollClaimRangeClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveRequest.startOn}`, sql`${hrLeaveRequest.endOn}`)})
    or exists(select 1 from ${hrLeaveSegment} where ${hrLeaveSegment.companyId}=${ctx.companyId} and ${hrLeaveSegment.requestId}=${hrLeaveRequest.id} and (
      not (${payrollCoverageRangeClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveSegment.date}`, sql`${hrLeaveSegment.date}`)})
      or not (${payrollClaimRangeClear(ctx, sql`${hrLeaveRequest.personId}`, sql`${hrLeaveSegment.date}`, sql`${hrLeaveSegment.date}`)})
    ))
  ))`;
}
export async function prepareLeavePayrollAdoption(
  ctx: HrContext,
  requestId: string
) {
  const condition = leavePayrollClear(ctx, requestId);
  const [blocked] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(and(eq(hrCompany.id, ctx.companyId), sql`not (${condition})`));
  if (blocked) throw new HrError(LEAVE_PAYROLL_FROZEN, 409);
  return guard({
    table: hrCompany,
    column: 'uen',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message: LEAVE_PAYROLL_FROZEN,
  });
}
