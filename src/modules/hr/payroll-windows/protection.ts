import { sql, type SQL } from 'drizzle-orm';

import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { HrContext } from '@/config/hr/types';

/** Correlated predicate for the actual hrPayroll row, never its posting month alone. */
export function payrollRowCoversRange(
  ctx: HrContext,
  personId: SQL,
  start: SQL,
  end: SQL
) {
  return sql`${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.personId}=${personId} and ${hrPayroll.status}='approved' and ${hrPayroll.adjustmentCaseId} is null and ((${hrPayroll.windowId} is null and ${hrPayroll.period} between substr(${start},1,7) and substr(${end},1,7)) or exists(select 1 from ${hrPayrollWindow} coverage_window where coverage_window.id=${hrPayroll.windowId} and coverage_window.company_id=${ctx.companyId} and coverage_window.person_id=${personId} and coverage_window.start_on<=${end} and coverage_window.end_on>=${start}))`;
}

/** Whole-day dependencies retain their original evidence, including dates with no worked slice. */
export function payrollRowClaimsRange(
  ctx: HrContext,
  personId: SQL,
  start: SQL,
  end: SQL
) {
  return sql`${hrPayroll.companyId}=${ctx.companyId} and ${hrPayroll.personId}=${personId} and ${hrPayroll.status}='approved' and exists(select 1 from ${hrPayrollSourceClaim} coverage_claim where coverage_claim.company_id=${ctx.companyId} and coverage_claim.person_id=${personId} and coverage_claim.payroll_id=${hrPayroll.id} and coverage_claim.status='active' and (coverage_claim.actual_date between ${start} and ${end} or json_extract(coverage_claim.snapshot_json,'$.wholeBusinessDate') between ${start} and ${end} or exists(select 1 from json_each(coverage_claim.snapshot_json,'$.wholeActualDates') claim_actual where claim_actual.value between ${start} and ${end}) or exists(select 1 from json_each(coverage_claim.snapshot_json,'$.wholeSourceDates') claim_source where claim_source.value between ${start} and ${end}) or (coverage_claim.group_key is not null and json_type(coverage_claim.snapshot_json,'$.wholeSourceDates') is null and date(json_extract(coverage_claim.snapshot_json,'$.wholeBusinessDate'),'+1 day') between ${start} and ${end})))`;
}

export function payrollRowProtectsRange(
  ctx: HrContext,
  personId: SQL,
  start: SQL,
  end: SQL
) {
  return sql`((${payrollRowCoversRange(ctx, personId, start, end)}) or (${payrollRowClaimsRange(ctx, personId, start, end)}))`;
}

export function payrollCoverageRangeClear(
  ctx: HrContext,
  personId: SQL,
  start: SQL,
  end: SQL
) {
  return sql`not exists(select 1 from ${hrPayroll} where ${payrollRowCoversRange(ctx, personId, start, end)})`;
}

export function payrollCoverageDatesClear(
  ctx: HrContext,
  personId: string | SQL,
  dates: SQL
) {
  const person = typeof personId === 'string' ? sql`${personId}` : personId;
  return sql`not exists(select 1 from ${hrPayroll} where exists(select 1 from json_each(${dates}) coverage_date where ${payrollRowCoversRange(ctx, person, sql`coverage_date.value`, sql`coverage_date.value`)}))`;
}
