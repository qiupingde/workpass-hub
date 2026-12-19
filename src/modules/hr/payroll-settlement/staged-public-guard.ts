import { eq, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrCompany } from '@/config/db/hr-core-schema';
import {
  hrAdvance,
  hrAllocation,
  hrOperationReceipt,
} from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { HrError } from '../core';

/** Internal staged payroll is not ready for employee publication or new cash outflows.
 * Also fail closed on a malformed internal receipt: it cannot be attributed safely. */
export function noInternalStagedPayroll(ctx: HrContext, payrollId: string) {
  return sql`not exists(select 1 from ${hrOperationReceipt} internal_receipt
    where internal_receipt.company_id=${ctx.companyId}
      and internal_receipt.action='payroll-settlement.approve.internalStaged'
      and case when json_valid(internal_receipt.result_json)
        then case when json_type(internal_receipt.result_json, '$.payrollId')='text'
          and length(json_extract(internal_receipt.result_json, '$.payrollId'))>0
          then json_extract(internal_receipt.result_json, '$.payrollId')=${payrollId} else 1 end
        else 1 end)
    and not exists(select 1 from ${hrAllocation} staged_allocation
      join ${hrAdvance} staged_advance on staged_advance.id=staged_allocation.advance_id and staged_advance.company_id=staged_allocation.company_id
      where staged_allocation.company_id=${ctx.companyId} and staged_allocation.payroll_id=${payrollId}
        and staged_allocation.status in ('reserved','settled')
        and staged_advance.status in ('installment_pending','installment_complete','installment_reversed'))`;
}

/** An early check gives a usable error; callers must also guard the final write. */
export async function assertPublicPayroll(ctx: HrContext, payrollId: string) {
  const [row] = await db()
    .select({ allowed: noInternalStagedPayroll(ctx, payrollId) })
    .from(hrCompany)
    .where(eq(hrCompany.id, ctx.companyId));
  if (!row || !Number(row.allowed))
    throw new HrError('Experimental staged payroll requires review.', 409);
}
