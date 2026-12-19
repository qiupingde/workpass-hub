import { sql } from 'drizzle-orm';

/** Fields read by the preview, including cross-linked inconsistent records. */
export function importHistorySnapshots(companyId: string, personIds: string[]) {
  const people = JSON.stringify(personIds);
  const payroll = sql<string>`(select coalesce(json_group_array(json_array(id, person_id, period, status, window_id, adjustment_case_id)), '[]') from (select p.id, p.person_id, p.period, p.status, p.window_id, p.adjustment_case_id from hr_payroll p where p.company_id = ${companyId} and (p.person_id in (select value from json_each(${people})) or p.id in (select w.current_payroll_id from hr_payroll_window w where w.company_id = ${companyId} and w.person_id in (select value from json_each(${people})))) order by p.id limit 10001))`;
  const windows = sql<string>`(select coalesce(json_group_array(json_array(id, person_id, current_payroll_id, posting_month, start_on, end_on)), '[]') from (select w.id, w.person_id, w.current_payroll_id, w.posting_month, w.start_on, w.end_on from hr_payroll_window w where w.company_id = ${companyId} and (w.person_id in (select value from json_each(${people})) or w.id in (select p.window_id from hr_payroll p where p.company_id = ${companyId} and p.person_id in (select value from json_each(${people})))) order by w.id limit 10001))`;
  return { payroll, windows };
}
