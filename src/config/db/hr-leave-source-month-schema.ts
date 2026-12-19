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
import { hrLeaveSourceCorrection } from './hr-leave-source-correction-schema';
import { hrLeaveSourcePosting } from './hr-leave-source-posting-schema';
import { hrPayroll } from './hr-operations-schema';
import { hrPayrollLineage } from './hr-payroll-adjustment-schema';

export const hrLeaveSourceMonthAssignment = sqliteTable(
  'hr_leave_source_month_assignment',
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
    lineageId: text('lineage_id')
      .notNull()
      .references(() => hrPayrollLineage.id),
    sourceFingerprint: text('source_fingerprint').notNull(),
    postingMonth: text('posting_month').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    proposerPeriodConfirmed: integer('proposer_period_confirmed').notNull(),
    reviewerPeriodConfirmed: integer('reviewer_period_confirmed'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewReason: text('review_reason'),
  },
  (t) => [
    uniqueIndex('hr_leave_source_month_draft')
      .on(t.companyId, t.postingId)
      .where(sql`${t.status}='draft'`),
    index('hr_leave_source_month_lookup').on(
      t.companyId,
      t.postingMonth,
      t.status
    ),
    check(
      'hr_leave_source_month_valid',
      sql`length(${t.sourceFingerprint})=64 and length(${t.postingMonth})=7 and ${t.postingMonth}>='2000-01' and ${t.postingMonth}<='2199-12' and date(${t.postingMonth}||'-01') is not null and strftime('%Y-%m',date(${t.postingMonth}||'-01'))=${t.postingMonth} and length(trim(${t.reason}))>0 and ${t.version}>0 and ${t.proposerPeriodConfirmed}=1 and ((${t.status}='draft' and ${t.reviewerPeriodConfirmed} is null and ${t.reviewedBy} is null and ${t.reviewedAt} is null and ${t.reviewReason} is null) or (${t.status} in ('approved','cancelled') and ${t.reviewerPeriodConfirmed} is not null and ${t.reviewerPeriodConfirmed}=1 and ${t.reviewedBy} is not null and ${t.reviewedAt} is not null and ${t.reviewReason} is not null and length(trim(${t.reviewReason}))>0)) and (${t.status}<>'approved' or ${t.reviewedBy}<>${t.createdBy})`
    ),
  ]
);

export const hrLeaveSourceMonthActive = sqliteTable(
  'hr_leave_source_month_active',
  {
    postingId: text('posting_id')
      .primaryKey()
      .references(() => hrLeaveSourcePosting.id),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    assignmentId: text('assignment_id')
      .notNull()
      .references(() => hrLeaveSourceMonthAssignment.id),
    activatedAt: integer('activated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_source_month_active_assignment').on(t.assignmentId),
  ]
);
export const hrLeaveSourceMonthRevocation = sqliteTable(
  'hr_leave_source_month_revocation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    postingId: text('posting_id')
      .notNull()
      .references(() => hrLeaveSourcePosting.id),
    assignmentId: text('assignment_id')
      .notNull()
      .references(() => hrLeaveSourceMonthAssignment.id),
    reason: text('reason').notNull(),
    status: text('status').notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    proposerPeriodConfirmed: integer('proposer_period_confirmed').notNull(),
    reviewerPeriodConfirmed: integer('reviewer_period_confirmed'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewReason: text('review_reason'),
  },
  (t) => [
    uniqueIndex('hr_leave_source_month_revocation_draft')
      .on(t.companyId, t.assignmentId)
      .where(sql`${t.status}='draft'`),
    uniqueIndex('hr_leave_source_month_revocation_approved')
      .on(t.companyId, t.assignmentId)
      .where(sql`${t.status}='approved'`),
    check(
      'hr_leave_source_month_revocation_valid',
      sql`length(trim(${t.reason}))>0 and ${t.version}>0 and ${t.proposerPeriodConfirmed}=1 and ((${t.status}='draft' and ${t.reviewerPeriodConfirmed} is null and ${t.reviewedBy} is null and ${t.reviewedAt} is null and ${t.reviewReason} is null) or (${t.status} in ('approved','cancelled') and ${t.reviewerPeriodConfirmed} is not null and ${t.reviewerPeriodConfirmed}=1 and ${t.reviewedBy} is not null and ${t.reviewedAt} is not null and ${t.reviewReason} is not null and length(trim(${t.reviewReason}))>0)) and (${t.status}<>'approved' or ${t.reviewedBy}<>${t.createdBy})`
    ),
  ]
);
