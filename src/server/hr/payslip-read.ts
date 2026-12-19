import { and, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic } from '@/core/db/atomic';
import { hrCompany, hrPerson } from '@/config/db/hr-core-schema';
import {
  hrAllocation,
  hrPayment,
  hrPayroll,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';
import { requirePerson } from '@/modules/hr/core';
import { permissionGuard } from '@/modules/hr/core/context';
import {
  affectedPayroll,
  requireV3Payroll,
} from '@/modules/hr/payroll-adjustments/compatibility';
import { requirePayrollRead } from '@/modules/hr/payroll-settlement/access';
import { current, HrError } from '@/modules/hr/payroll-settlement/shared';
import { requireV1Payroll } from '@/modules/hr/payroll-windows/compatibility';

import { noticeSessionGuard } from './notice-session';

/** Check every selected row, including additions and removals, in one database snapshot. */
function unchangedRows(
  table: typeof hrPayment | typeof hrAllocation,
  rows: any[],
  payrollId: string,
  companyId: string
): SQL {
  const comparisons = Object.entries(getTableColumns(table)).map(
    ([key, column]) => sql`${column} is json_extract(j.value, ${`$.${key}`})`
  );
  const same = sql.join(comparisons, sql` and `);
  return sql`(select count(*) from ${table} where ${table.companyId}=${companyId} and ${table.payrollId}=${payrollId})=${rows.length}
    and not exists(select 1 from json_each(${JSON.stringify(rows)}) j where not exists(select 1 from ${table} where ${same}))`;
}

/** Existing financial HTML contains management references/notes. Its scope stays
 * management-only; employee delivery uses the safe published settlement DTO. */
export async function readPayrollStatementInput(
  ctx: HrContext,
  id: unknown,
  sessionId?: string
) {
  const { payroll } = await requirePayrollRead(ctx, id, 'management');
  requireV1Payroll(payroll);
  await requireV3Payroll(ctx, payroll, undefined);
  const person = await requirePerson(ctx, payroll.personId);
  const [[company], allocations, payments] = await Promise.all([
    db().select().from(hrCompany).where(eq(hrCompany.id, ctx.companyId)),
    db()
      .select()
      .from(hrAllocation)
      .where(
        and(
          eq(hrAllocation.companyId, ctx.companyId),
          eq(hrAllocation.payrollId, payroll.id)
        )
      ),
    db()
      .select()
      .from(hrPayment)
      .where(
        and(
          eq(hrPayment.companyId, ctx.companyId),
          eq(hrPayment.payrollId, payroll.id)
        )
      ),
  ]);
  if (!company) throw new HrError('Company not found.', 404);
  const payrollColumns = getTableColumns(hrPayroll);
  const samePayroll = Object.entries(payrollColumns).map(
    ([key, column]) => sql`${column} is ${(payroll as any)[key]}`
  );
  const [unchanged] = await db()
    .select({ id: hrPayroll.id })
    .from(hrPayroll)
    .where(
      and(
        ...samePayroll,
        sql`not ${affectedPayroll}`,
        sql`exists(select 1 from ${hrPerson} where ${hrPerson.id}=${person.id} and ${hrPerson.companyId}=${ctx.companyId} and ${hrPerson.fullName} is ${person.fullName} and ${hrPerson.personnelCode} is ${person.personnelCode} and ${hrPerson.payslipLocale} is ${person.payslipLocale} and ${hrPerson.nationality} is ${person.nationality} and ${hrPerson.homeRegion} is ${person.homeRegion})`,
        sql`exists(select 1 from ${hrCompany} where ${hrCompany.id}=${company.id} and ${hrCompany.name} is ${company.name} and ${hrCompany.uen} is ${company.uen})`,
        unchangedRows(hrAllocation, allocations, payroll.id, ctx.companyId),
        unchangedRows(hrPayment, payments, payroll.id, ctx.companyId)
      )
    );
  if (!unchanged)
    throw new HrError('Record changed. Refresh and try again.', 409);
  await current(ctx);
  if (sessionId)
    await atomic(() => [
      permissionGuard(ctx),
      noticeSessionGuard(ctx, sessionId),
    ]);
  return { payroll, person, company, allocations, payments };
}
