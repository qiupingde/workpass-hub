import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { claimPaymentAllocation } from '@/config/db/hr-claim-schema';
import { hrPayrollSourceClaim } from '@/config/db/hr-payroll-settlement-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';

/** Until payment allocation and reversal are integrated, all cash and bank paths fail closed. */
export function payrollHasNoExpenseClaims(ctx: HrContext, payrollId: string) {
  return sql`not exists(select 1 from ${hrPayrollSourceClaim} reimbursement_source where reimbursement_source.company_id=${ctx.companyId} and reimbursement_source.payroll_id=${payrollId} and reimbursement_source.source_kind='expense_claim' and reimbursement_source.status='active') and not exists(select 1 from ${claimPaymentAllocation} reimbursement_allocation where reimbursement_allocation.company_id=${ctx.companyId} and reimbursement_allocation.source_id=${payrollId} and reimbursement_allocation.source_kind='payroll' and reimbursement_allocation.state in ('reserved','paid'))`;
}

export async function assertPayrollHasNoExpenseClaims(
  ctx: HrContext,
  payrollId: string
) {
  const [source] = await db()
    .select({ id: hrPayrollSourceClaim.id })
    .from(hrPayrollSourceClaim)
    .where(
      and(
        eq(hrPayrollSourceClaim.companyId, ctx.companyId),
        eq(hrPayrollSourceClaim.payrollId, payrollId),
        eq(hrPayrollSourceClaim.sourceKind, 'expense_claim'),
        eq(hrPayrollSourceClaim.status, 'active')
      )
    )
    .limit(1);
  const [allocation] = await db()
    .select({ id: claimPaymentAllocation.id })
    .from(claimPaymentAllocation)
    .where(
      and(
        eq(claimPaymentAllocation.companyId, ctx.companyId),
        eq(claimPaymentAllocation.sourceId, payrollId),
        eq(claimPaymentAllocation.sourceKind, 'payroll'),
        sql`${claimPaymentAllocation.state} in ('reserved','paid')`
      )
    )
    .limit(1);
  if (source || allocation)
    throw new HrError(
      'Payments and bank operations are unavailable for payroll containing reimbursement claims.',
      409
    );
}
