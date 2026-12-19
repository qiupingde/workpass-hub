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
import { hrLeaveRevocation } from './hr-leave-entitlement-schema';
import { hrLeaveRequest } from './hr-leave-schema';

/** Tracking only: a draft never changes leave, payroll, balances or payments. */
export const hrLeaveSourceCorrection = sqliteTable(
  'hr_leave_source_correction',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    revocationId: text('revocation_id').references(() => hrLeaveRevocation.id),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('draft'),
    sourceFingerprint: text('source_fingerprint').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
    reason: text('reason').notNull(),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    cancelledAt: integer('cancelled_at'),
    cancelledBy: text('cancelled_by'),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    uniqueIndex('hr_leave_source_correction_open')
      .on(t.companyId, t.requestId)
      .where(sql`${t.status}='draft'`),
    index('hr_leave_source_correction_person').on(
      t.companyId,
      t.personId,
      t.status
    ),
    check(
      'hr_leave_source_correction_kind',
      sql`(${t.kind}='late_leave' and ${t.revocationId} is null) or (${t.kind}='revocation' and ${t.revocationId} is not null)`
    ),
    check(
      'hr_leave_source_correction_state',
      sql`(${t.status}='draft' and ${t.cancelledAt} is null and ${t.cancelledBy} is null and ${t.cancelReason} is null) or (${t.status}='cancelled' and ${t.cancelledAt} is not null and ${t.cancelledBy} is not null and length(${t.cancelReason})>0)`
    ),
    check(
      'hr_leave_source_correction_input',
      sql`${t.version}>0 and length(${t.sourceFingerprint})=64 and json_valid(${t.snapshotJson}) and json_type(${t.snapshotJson})='object' and length(${t.reason})>0`
    ),
  ]
);
