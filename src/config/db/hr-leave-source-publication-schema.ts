import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrLeaveSourceCorrection } from './hr-leave-source-correction-schema';
import { hrLeaveSourcePosting } from './hr-leave-source-posting-schema';
import { hrPayroll } from './hr-operations-schema';

export const hrLeaveSourcePublication = sqliteTable(
  'hr_leave_source_publication',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    postingId: text('posting_id')
      .notNull()
      .references(() => hrLeaveSourcePosting.id),
    correctionId: text('correction_id')
      .notNull()
      .references(() => hrLeaveSourceCorrection.id),
    sourceFingerprint: text('source_fingerprint').notNull(),
    revision: integer('revision').notNull(),
    version: integer('version').notNull(),
    status: text('status').notNull(),
    publishedAt: integer('published_at').notNull(),
    publishedBy: text('published_by').notNull(),
    withdrawnAt: integer('withdrawn_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawalReason: text('withdrawal_reason'),
  },
  (t) => [
    uniqueIndex('hr_leave_source_publication_revision').on(
      t.companyId,
      t.postingId,
      t.revision
    ),
    uniqueIndex('hr_leave_source_publication_active')
      .on(t.companyId, t.postingId)
      .where(sql`${t.status}='published'`),
    check(
      'hr_leave_source_publication_state',
      sql`length(${t.sourceFingerprint})=64 and ${t.revision}>0 and ${t.version}>0 and ((${t.status}='published' and ${t.withdrawnAt} is null and ${t.withdrawnBy} is null and ${t.withdrawalReason} is null) or (${t.status}='withdrawn' and ${t.withdrawnAt} is not null and ${t.withdrawnBy} is not null and ${t.withdrawalReason} is not null and length(trim(${t.withdrawalReason}))>0))`
    ),
  ]
);
