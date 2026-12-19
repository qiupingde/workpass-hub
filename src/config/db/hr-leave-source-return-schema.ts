import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrLeaveSourcePosting } from './hr-leave-source-posting-schema';
import { hrPayrollLineage } from './hr-payroll-adjustment-schema';

/** A recorded actual receipt from an employee, never an automatic debit. */
export const hrLeaveSourceReturn = sqliteTable(
  'hr_leave_source_return',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    lineageId: text('lineage_id')
      .notNull()
      .references(() => hrPayrollLineage.id),
    postingId: text('posting_id')
      .notNull()
      .references(() => hrLeaveSourcePosting.id),
    kind: text('kind').notNull(),
    amountCents: integer('amount_cents').notNull(),
    occurredOn: text('occurred_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('posted'),
    reversesId: text('reverses_id').references(
      (): AnySQLiteColumn => hrLeaveSourceReturn.id
    ),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_source_return_reversal').on(
      t.companyId,
      t.reversesId
    ),
    index('hr_leave_source_return_lineage').on(
      t.companyId,
      t.lineageId,
      t.createdAt
    ),
    check(
      'hr_leave_source_return_details',
      sql`length(${t.occurredOn})=10 and ${t.occurredOn}>='2000-01-01' and ${t.occurredOn}<='2199-12-31' and date(${t.occurredOn},'+0 days') is not null and date(${t.occurredOn},'+0 days')=${t.occurredOn} and ${t.method} in ('cash','bank_transfer','other') and length(trim(${t.reason})) between 1 and 2000`
    ),
    check(
      'hr_leave_source_return_amount',
      sql`${t.amountCents}>0 and ${t.amountCents}<=100000000 and ${t.version}>0`
    ),
    check(
      'hr_leave_source_return_kind',
      sql`(${t.kind}='cash_return' and ${t.reversesId} is null and ${t.status} in ('posted','reversed')) or (${t.kind}='cash_return_reversal' and ${t.reversesId} is not null and ${t.reversesId}<>${t.id} and ${t.status}='posted')`
    ),
  ]
);
