import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';

/** Request dates are calendar dates, not a payroll deduction or leave balance. */
export const hrLeaveRequest = sqliteTable(
  'hr_leave_request',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    userId: text('user_id').notNull(),
    leaveType: text('leave_type').notNull(),
    startOn: text('start_on').notNull(),
    endOn: text('end_on').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('pending'),
    reviewReason: text('review_reason').notNull().default(''),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_leave_company_person_dates').on(
      t.companyId,
      t.personId,
      t.startOn,
      t.endOn
    ),
    index('hr_leave_company_status').on(t.companyId, t.status, t.createdAt),
    check(
      'hr_leave_status',
      sql`${t.status} in ('pending', 'approved', 'rejected', 'cancelled')`
    ),
    check(
      'hr_leave_type',
      sql`${t.leaveType} in ('annual', 'sick', 'unpaid', 'other')`
    ),
    check(
      'hr_leave_dates',
      sql`julianday(${t.endOn}) - julianday(${t.startOn}) between 0 and 30`
    ),
  ]
);
