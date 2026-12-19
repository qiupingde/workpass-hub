import { and, sql, type SQL } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrPayroll } from '@/config/db/hr-operations-schema';
import type { HrContext } from '@/config/hr/types';

import { requireV3Collection } from '../payroll-adjustments/compatibility';
import {
  current,
  HrError,
  type PayrollRow,
} from '../payroll-settlement/shared';

export const PAYROLL_UPGRADE_REQUIRED =
  'This payroll uses an explicit date window. Upgrade to a client that supports payroll windows.';
export function requireV1Payroll(row: Pick<PayrollRow, 'windowId'>) {
  if (row.windowId)
    throw Object.assign(new HrError(PAYROLL_UPGRADE_REQUIRED, 409), {
      reasonCode: 'payroll_upgrade_required',
    });
}
/** Caller supplies its complete, already authorized visibility/filter condition. */
export async function requireV1PayrollCollection(ctx: HrContext, where: SQL) {
  const [row] = await db()
    .select({ windowId: hrPayroll.windowId })
    .from(hrPayroll)
    .where(and(where, sql`${hrPayroll.windowId} is not null`))
    .limit(1);
  await current(ctx);
  if (row) requireV1Payroll(row);
  await requireV3Collection(ctx, where, undefined);
}
