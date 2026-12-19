import { and, eq, gte, lte, ne, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { hrTimesheet } from '@/config/db/hr-operations-schema';
import type { PayrollUnapprovedTimeSummary } from '@/config/hr/payroll-settlement';
import type { HrContext } from '@/config/hr/types';

/** Advisory snapshot only; it does not alter payroll sources or authorize payment. */
export async function unapprovedTimeSummary(
  ctx: HrContext,
  personId: string,
  startOn: string,
  endOn: string
): Promise<PayrollUnapprovedTimeSummary | null> {
  // A restricted viewer must not receive a partial count that appears complete.
  // Current payroll-writing roles are admin and finance; scope-limited roles
  // remain unavailable even if future permissions expand.
  if (
    !ctx.permissions.includes('time.read') ||
    !['admin', 'finance'].includes(ctx.role)
  )
    return null;
  const rows = await db()
    .select({ status: hrTimesheet.status, count: sql<number>`count(*)` })
    .from(hrTimesheet)
    .where(
      and(
        eq(hrTimesheet.companyId, ctx.companyId),
        eq(hrTimesheet.personId, personId),
        gte(hrTimesheet.date, startOn),
        lte(hrTimesheet.date, endOn),
        ne(hrTimesheet.status, 'approved'),
        ne(hrTimesheet.status, 'void')
      )
    )
    .groupBy(hrTimesheet.status);
  const result: PayrollUnapprovedTimeSummary = {
    draft: 0,
    submitted: 0,
    rejected: 0,
    other: 0,
  };
  for (const row of rows) {
    const n = Number(row.count);
    if (row.status === 'draft') result.draft += n;
    else if (row.status === 'submitted') result.submitted += n;
    else if (row.status === 'rejected') result.rejected += n;
    else result.other += n;
  }
  return result;
}
