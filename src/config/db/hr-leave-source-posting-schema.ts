import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrLeaveRequest } from './hr-leave-schema';
import { hrLeaveSourceCorrection } from './hr-leave-source-correction-schema';
import { hrPayroll } from './hr-operations-schema';
import { hrPayrollLineage } from './hr-payroll-adjustment-schema';

/** Append-only proof for one source correction. This table alone does not post
 * a correction: it must be inserted with its leave and payroll journal steps. */
export const hrLeaveSourcePosting = sqliteTable(
  'hr_leave_source_posting',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    correctionId: text('correction_id')
      .notNull()
      .references(() => hrLeaveSourceCorrection.id),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    lineageId: text('lineage_id')
      .notNull()
      .references(() => hrPayrollLineage.id),
    originalFingerprint: text('original_fingerprint').notNull(),
    targetFingerprint: text('target_fingerprint').notNull(),
    targetAtomsJson: text('target_atoms_json').notNull(),
    signedDeltaCents: integer('signed_delta_cents').notNull(),
    lineageVersion: integer('lineage_version').notNull(),
    beforeJson: text('before_json').notNull(),
    afterJson: text('after_json').notNull(),
    reviewerId: text('reviewer_id').notNull(),
    approvedAt: integer('approved_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_source_posting_correction').on(
      t.companyId,
      t.correctionId
    ),
    uniqueIndex('hr_leave_source_posting_request').on(t.companyId, t.requestId),
    uniqueIndex('hr_leave_source_posting_lineage').on(t.companyId, t.lineageId),
    check(
      'hr_leave_source_posting_proof',
      sql`length(${t.originalFingerprint})=64 and length(${t.targetFingerprint})=64 and json_valid(${t.targetAtomsJson}) and json_type(${t.targetAtomsJson})='array' and ${t.signedDeltaCents} between -100000000 and 100000000 and ${t.lineageVersion}=1 and json_valid(${t.beforeJson}) and json_type(${t.beforeJson})='object' and json_valid(${t.afterJson}) and json_type(${t.afterJson})='object' and length(${t.reviewerId})>0 and ${t.approvedAt}>0`
    ),
  ]
);
