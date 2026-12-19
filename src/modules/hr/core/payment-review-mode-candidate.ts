/** Isolated test-only gate shared by consumers; it is not a production switch. */
import { eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { db } from '@/core/db';
import { guard } from '@/core/db/atomic';
import { hrCompany } from '@/config/db/hr-core-schema';

export const paymentReviewModeCandidateTable = sqliteTable(
  'hr_payment_review_mode_candidate',
  {
    companyId: text('company_id').primaryKey(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    version: integer('version').notNull(),
  }
);
export function paymentReviewCandidateEnabled() {
  return (
    process.env.NODE_ENV === 'test' &&
    process.env.HR_PAYMENT_REVIEW_CANDIDATE === '1'
  );
}
export async function capturePaymentReviewMode(companyId: string) {
  if (!paymentReviewCandidateEnabled()) return null;
  const mode = paymentReviewModeCandidateTable;
  const [row] = await db()
    .select()
    .from(mode)
    .where(eq(mode.companyId, companyId));
  const condition = row
    ? sql`exists(select 1 from ${mode} where ${mode.companyId}=${companyId} and ${mode.version}=${row.version} and ${mode.enabled}=${row.enabled ? 1 : 0})`
    : sql`not exists(select 1 from ${mode} where ${mode.companyId}=${companyId})`;
  return {
    enabled: row?.enabled === true,
    version: row?.version ?? 0,
    guard: guard({
      table: hrCompany,
      // Separate anchor from membership and clock guards so a failed constraint
      // identifies the actual guard when the optional candidate is enabled.
      column: 'cpfNumber',
      where: eq(hrCompany.id, companyId),
      require: condition,
      message: 'Payment review settings changed.',
    }),
  };
}
