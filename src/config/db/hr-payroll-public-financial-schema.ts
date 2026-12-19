import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrPayroll } from './hr-operations-schema';
import { hrPayrollPublication } from './hr-payroll-settlement-schema';

export const hrPayrollPublicFinancialSnapshot = sqliteTable(
  'hr_payroll_public_financial_snapshot',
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
    publicationId: text('publication_id')
      .notNull()
      .references(() => hrPayrollPublication.id),
    revision: integer('revision').notNull(),
    capturedAt: integer('captured_at').notNull(),
    payloadJson: text('payload_json').notNull(),
    publishedBy: text('published_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_public_financial_lookup').on(
      t.companyId,
      t.payrollId,
      t.publicationId,
      t.revision
    ),
    check(
      'hr_payroll_public_financial_json',
      sql`json_valid(${t.payloadJson}) and ${t.revision}>0`
    ),
  ]
);
