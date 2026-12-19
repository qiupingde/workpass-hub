import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';

/** Contact changes stay separate from the current person until independent approval. */
export const hrProfileChange = sqliteTable(
  'hr_profile_change',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    applicantId: text('applicant_id').notNull(),
    personVersion: integer('person_version').notNull(),
    beforeJson: text('before_json').notNull(),
    changesJson: text('changes_json').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    version: integer('version').notNull().default(1),
    reviewerId: text('reviewer_id'),
    reviewReason: text('review_reason'),
    createdAt: integer('created_at').notNull(),
    decidedAt: integer('decided_at'),
  },
  (t) => [
    uniqueIndex('hr_profile_change_pending')
      .on(t.companyId, t.personId)
      .where(sql`${t.status} = 'pending'`),
    index('hr_profile_change_company_status').on(
      t.companyId,
      t.status,
      t.createdAt
    ),
    check(
      'hr_profile_change_state',
      sql`${t.personVersion}>0 and ${t.version}>0 and json_valid(${t.beforeJson}) and json_valid(${t.changesJson}) and length(trim(${t.reason}))>0 and ((${t.status}='pending' and ${t.reviewerId} is null and ${t.reviewReason} is null and ${t.decidedAt} is null) or (${t.status} in ('approved','rejected','cancelled') and ${t.reviewerId} is not null and ${t.reviewReason} is not null and length(trim(${t.reviewReason}))>0 and ${t.decidedAt} is not null))`
    ),
  ]
);
