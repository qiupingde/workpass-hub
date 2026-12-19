import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import { hrPayrollLineage } from '@/config/db/hr-payroll-adjustment-schema';
import { hrPayrollWindow } from '@/config/db/hr-payroll-window-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';
import { payrollSnapshot } from '../payroll-settlement/read-model';
import type { PayrollRow } from '../payroll-settlement/shared';

/** Callers must authorize access, validate the salary calculation and allocation,
 * and execute the returned guard in their atomic read/write transaction. */
export async function prepareSalaryWindowSource(
  ctx: HrContext,
  payroll: PayrollRow
) {
  if (
    payroll.companyId !== ctx.companyId ||
    payroll.status !== 'approved' ||
    payroll.mode !== 'source' ||
    !payroll.windowId ||
    !payroll.currentCalculationId ||
    payroll.adjustmentCaseId ||
    payroll.replacesPayrollId ||
    payroll.currency !== 'SGD'
  )
    throw new HrError(
      'Regular payroll window is unavailable for salary allocation.',
      409
    );
  payrollSnapshot(payroll);
  const [window] = await db()
    .select()
    .from(hrPayrollWindow)
    .where(
      and(
        eq(hrPayrollWindow.companyId, ctx.companyId),
        eq(hrPayrollWindow.id, payroll.windowId)
      )
    );
  const [lineage] = await db()
    .select({ id: hrPayrollLineage.id })
    .from(hrPayrollLineage)
    .where(
      and(
        eq(hrPayrollLineage.companyId, ctx.companyId),
        eq(hrPayrollLineage.originalPayrollId, payroll.id)
      )
    )
    .limit(1);
  if (
    !window ||
    window.kind !== 'regular' ||
    window.personId !== payroll.personId ||
    window.currentPayrollId !== payroll.id ||
    window.postingMonth !== payroll.period ||
    lineage
  )
    throw new HrError(
      'Regular payroll window is unavailable for salary allocation.',
      409
    );
  const guard = sql`exists(select 1 from ${hrPayroll} p join ${hrPayrollWindow} w on w.id=p.window_id and w.company_id=p.company_id and w.person_id=p.person_id
    where p.company_id=${ctx.companyId} and p.id=${payroll.id} and p.person_id=${payroll.personId} and p.status='approved' and p.mode='source' and p.version=${payroll.version}
    and p.window_id=${window.id} and p.period=${payroll.period} and p.currency=${payroll.currency} and p.current_calculation_id=${payroll.currentCalculationId} and p.snapshot_json=${payroll.snapshotJson}
    and p.adjustment_case_id is null and p.replaces_payroll_id is null
    and w.kind='regular' and w.current_payroll_id=p.id and w.version=${window.version} and w.posting_month=${window.postingMonth} and w.start_on=${window.startOn} and w.end_on=${window.endOn} and w.scheduled_pay_on=${window.scheduledPayOn} and w.fixed_allowance_posting=${window.fixedAllowancePosting} and w.timezone=${window.timezone}
    and not exists(select 1 from ${hrPayrollLineage} l where l.company_id=p.company_id and l.original_payroll_id=p.id))`;
  return { window, guard };
}
