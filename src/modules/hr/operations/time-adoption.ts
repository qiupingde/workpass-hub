import { and, eq, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { payrollCoverageDatesClear } from '../payroll-windows/protection';

export const TIME_PAYROLL_FROZEN =
  'Approved payroll protects these employee dates. Resolve payroll before changing time.';
export function timeAdoptionCondition(
  ctx: HrContext,
  personId: string,
  date: string
) {
  return timeAdoptionRangeCondition(ctx, personId, [date]);
}
export function timeAdoptionRangeCondition(
  ctx: HrContext,
  personId: string,
  dates: readonly string[]
) {
  const payload = JSON.stringify([...new Set(dates)]);
  return sql`${payrollCoverageDatesClear(ctx, personId, sql`${payload}`)} and not exists(select 1 from ${hrPayrollSourceClaim} c join ${hrPayroll} p on p.company_id=c.company_id and p.id=c.payroll_id where c.company_id=${ctx.companyId} and c.person_id=${personId} and c.status='active' and p.status='approved' and (c.actual_date in(select value from json_each(${payload})) or json_extract(c.snapshot_json,'$.wholeBusinessDate') in(select value from json_each(${payload})) or exists(select 1 from json_each(c.snapshot_json,'$.wholeActualDates') d where d.value in(select value from json_each(${payload}))) or exists(select 1 from json_each(c.snapshot_json,'$.wholeSourceDates') d where d.value in(select value from json_each(${payload}))) or (c.group_key is not null and json_type(c.snapshot_json,'$.wholeSourceDates') is null and date(json_extract(c.snapshot_json,'$.wholeBusinessDate'),'+1 day') in(select value from json_each(${payload})))))`;
}
export async function prepareTimeAdoptionRange(
  ctx: HrContext,
  personId: string,
  dates: readonly string[]
) {
  const condition = timeAdoptionRangeCondition(ctx, personId, dates);
  const [locked] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(and(eq(hrCompany.id, ctx.companyId), sql`not (${condition})`));
  if (locked) throw new HrError(TIME_PAYROLL_FROZEN, 409);
  return guard({
    table: hrCompany,
    column: 'currency',
    where: eq(hrCompany.id, ctx.companyId),
    require: condition,
    message: TIME_PAYROLL_FROZEN,
  });
}
export function timeAdoptionGuard(
  ctx: HrContext,
  personId: string,
  date: string
) {
  return guard({
    table: hrCompany,
    column: 'currency',
    where: eq(hrCompany.id, ctx.companyId),
    require: timeAdoptionCondition(ctx, personId, date),
    message: TIME_PAYROLL_FROZEN,
  });
}
export async function assertTimeMonthWritable(
  ctx: HrContext,
  personId: string,
  date: string
) {
  const [locked] = await db()
    .select({ id: hrCompany.id })
    .from(hrCompany)
    .where(
      and(
        eq(hrCompany.id, ctx.companyId),
        sql`not (${timeAdoptionCondition(ctx, personId, date)})`
      )
    )
    .limit(1);
  if (locked) throw new HrError(TIME_PAYROLL_FROZEN, 409);
}

/** Full frozen rich group dependencies also protect dates outside the settled month.
 * Pre-release rich claims without the explicit span conservatively protect the next day;
 * they are never rewritten or given invented actual work minutes.
 */
export function payrollClaimRangeClear(
  ctx: HrContext,
  personId: SQL,
  start: SQL,
  end: SQL
) {
  return sql`not exists(select 1 from ${hrPayrollSourceClaim} c join ${hrPayroll} p on p.company_id=c.company_id and p.id=c.payroll_id where c.company_id=${ctx.companyId} and c.person_id=${personId} and c.status='active' and p.status='approved' and (c.actual_date between ${start} and ${end} or json_extract(c.snapshot_json,'$.wholeBusinessDate') between ${start} and ${end} or exists(select 1 from json_each(c.snapshot_json,'$.wholeActualDates') d where d.value between ${start} and ${end}) or exists(select 1 from json_each(c.snapshot_json,'$.wholeSourceDates') d where d.value between ${start} and ${end}) or (c.group_key is not null and json_type(c.snapshot_json,'$.wholeSourceDates') is null and date(json_extract(c.snapshot_json,'$.wholeBusinessDate'),'+1 day') between ${start} and ${end})))`;
}
