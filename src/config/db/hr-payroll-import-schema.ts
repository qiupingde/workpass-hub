import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany } from './hr-core-schema';

/** Internal import reservation; it is neither a payroll draft nor proof of payment. */
export const hrPayrollImportBatch = sqliteTable(
  'hr_payroll_import_batch',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    createdBy: text('created_by').notNull(),
    requestKey: text('request_key').notNull(),
    fileHash: text('file_hash').notNull(),
    requestHash: text('request_hash').notNull(),
    state: text('state').notNull().default('reserved'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_import_batch_request').on(
      t.companyId,
      t.requestKey
    ),
    uniqueIndex('hr_payroll_import_batch_file').on(t.companyId, t.fileHash),
    index('hr_payroll_import_batch_actor').on(
      t.companyId,
      t.createdBy,
      t.createdAt
    ),
    check(
      'hr_payroll_import_batch_valid',
      sql`length(${t.id}) between 1 and 100 and length(${t.createdBy}) between 1 and 100 and length(${t.requestKey}) between 8 and 120 and length(${t.fileHash})=64 and ${t.fileHash} not glob '*[^0-9a-f]*' and length(${t.requestHash})=64 and ${t.requestHash} not glob '*[^0-9a-f]*' and ${t.state}='reserved'`
    ),
  ]
);
