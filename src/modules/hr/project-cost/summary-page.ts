import { and, gt, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { hrPayroll } from '@/config/db/hr-operations-schema';

/** A page is a query-time slice, never a complete or locked month snapshot. */
export const summaryPageSchema = z
  .object({
    after: z.string().min(1).max(100).nullable().default(null),
    limit: z.number().int().min(1).max(10),
  })
  .strict();
export type SummaryPage = z.infer<typeof summaryPageSchema>;

export function summaryPageRange(range: SQL, page?: SummaryPage) {
  return page?.after ? and(range, gt(hrPayroll.id, page.after))! : range;
}

/** Compare the ordered page plus lookahead in the same final atomic check. */
export function summaryPageGuard(range: SQL, ids: string[], limit: number) {
  const expected = JSON.stringify(ids);
  return sql`(select coalesce(json_group_array(v.id),'[]') from (select ${hrPayroll.id} as id from ${hrPayroll} where ${range} order by ${hrPayroll.id} limit ${limit + 1}) v)=${expected}`;
}

export function summaryPageResult(page: SummaryPage, ids: string[]) {
  const selected = ids.slice(0, page.limit);
  return {
    after: page.after,
    limit: page.limit,
    payrollIds: selected,
    nextCursor: ids.length > page.limit ? selected[selected.length - 1]! : null,
    consistency: 'independent_query' as const,
    fullMonth: false as const,
  };
}
