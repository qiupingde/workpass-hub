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
import { hrPayment, hrPayroll } from './hr-operations-schema';

const meta = () => ({
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  createdBy: text('created_by').notNull(),
});

// Revisions are retained: a batch always refers to its original profile row.
export const hrBankProfile = sqliteTable(
  'hr_bank_profile',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    profileKey: text('profile_key').notNull(),
    revision: integer('revision').notNull().default(1),
    isCurrent: integer('is_current', { mode: 'boolean' })
      .notNull()
      .default(true),
    bankId: text('bank_id').notNull(),
    label: text('label').notNull(),
    debitAccountMasked: text('debit_account_masked').notNull(),
    // Includes debit account, approved declarative specification and confirmation.
    detailsEncrypted: text('details_encrypted').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    companyConfirmed: integer('company_confirmed', { mode: 'boolean' })
      .notNull()
      .default(false),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_bank_profile_revision').on(
      t.companyId,
      t.profileKey,
      t.revision
    ),
    index('hr_bank_profile_company').on(t.companyId, t.isCurrent),
  ]
);

export const hrBankBeneficiary = sqliteTable(
  'hr_bank_beneficiary',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    // Slot 1 remains the legacy/default bank payment destination.
    slot: integer('slot').notNull().default(1),
    bankBic: text('bank_bic').notNull(),
    accountMasked: text('account_masked').notNull(),
    detailsEncrypted: text('details_encrypted').notNull(),
    // Maker-checker: whoever last changed the account details (changedBy) cannot
    // confirm them; a batch may pay only a confirmed beneficiary.
    changedBy: text('changed_by'),
    confirmedBy: text('confirmed_by'),
    confirmedAt: integer('confirmed_at'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_bank_beneficiary_person_slot').on(
      t.companyId,
      t.personId,
      t.slot
    ),
    check('hr_bank_beneficiary_slot', sql`${t.slot} in (1,2)`),
  ]
);

// Immutable revisions; a current revision is a reusable configuration, not
// authorization to pay. Execution must freeze and revalidate the revision.
export const hrPayrollSplitRule = sqliteTable(
  'hr_payroll_split_rule',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    ruleKey: text('rule_key').notNull(),
    revision: integer('revision').notNull(),
    isCurrent: integer('is_current', { mode: 'boolean' })
      .notNull()
      .default(true),
    startsOn: text('starts_on').notNull(),
    endsOn: text('ends_on'),
    linesJson: text('lines_json').notNull(),
    accountsJson: text('accounts_json').notNull(),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_split_rule_revision').on(
      t.companyId,
      t.ruleKey,
      t.revision
    ),
    uniqueIndex('hr_payroll_split_rule_current')
      .on(t.companyId, t.ruleKey)
      .where(sql`${t.isCurrent} = 1`),
    index('hr_payroll_split_rule_person').on(
      t.companyId,
      t.personId,
      t.isCurrent
    ),
    check(
      'hr_payroll_split_rule_revision_valid',
      sql`${t.revision} > 0 and ${t.version} > 0 and ${t.isCurrent} in (0,1)`
    ),
    check(
      'hr_payroll_split_rule_dates',
      sql`${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}`
    ),
  ]
);

// Draft plans are unreserved proposals, never payment authorization.
export const hrPayrollSplitPlan = sqliteTable(
  'hr_payroll_split_plan',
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
    payrollVersion: integer('payroll_version').notNull(),
    ruleId: text('rule_id')
      .notNull()
      .references(() => hrPayrollSplitRule.id),
    ruleVersion: integer('rule_version').notNull(),
    ruleRevision: integer('rule_revision').notNull(),
    paymentOn: text('payment_on').notNull(),
    amountCents: integer('amount_cents').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
    status: text('status').notNull().default('draft'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: integer('cancelled_at'),
    ...meta(),
  },
  (t) => [
    index('hr_payroll_split_plan_payroll').on(
      t.companyId,
      t.payrollId,
      t.createdAt
    ),
    uniqueIndex('hr_payroll_split_plan_open')
      .on(t.companyId, t.payrollId)
      .where(sql`${t.status} = 'draft'`),
    check(
      'hr_payroll_split_plan_status',
      sql`${t.status} in ('draft','cancelled')`
    ),
    check(
      'hr_payroll_split_plan_amount',
      sql`${t.amountCents} > 0 and ${t.amountCents} <= 100000000 and ${t.payrollVersion} > 0 and ${t.ruleVersion} > 0 and ${t.ruleRevision} > 0`
    ),
  ]
);

export const hrPayrollPaymentBatch = sqliteTable(
  'hr_payroll_payment_batch',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    profileId: text('profile_id')
      .notNull()
      .references(() => hrBankProfile.id),
    bankId: text('bank_id').notNull(),
    status: text('status').notNull().default('prepared'),
    paymentDate: text('payment_date').notNull(),
    reference: text('reference').notNull(),
    itemCount: integer('item_count').notNull(),
    totalAmountCents: integer('total_amount_cents').notNull(),
    snapshotEncrypted: text('snapshot_encrypted').notNull(),
    submittedReference: text('submitted_reference'),
    submissionEvidence: text('submission_evidence'),
    submittedAt: integer('submitted_at'),
    submittedBy: text('submitted_by'),
    cancellationReason: text('cancellation_reason'),
    cancellationDisposition: text('cancellation_disposition'),
    cancellationEvidence: text('cancellation_evidence'),
    cancelledAt: integer('cancelled_at'),
    cancelledBy: text('cancelled_by'),
    ...meta(),
  },
  (t) => [
    index('hr_bank_batch_company').on(t.companyId, t.createdAt),
    check(
      'hr_bank_batch_status',
      sql`${t.status} in ('prepared','exported','submitted','cancelled')`
    ),
    check(
      'hr_bank_batch_total',
      sql`${t.itemCount} > 0 and ${t.totalAmountCents} > 0`
    ),
  ]
);

export const hrPayrollPaymentItem = sqliteTable(
  'hr_payroll_payment_item',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    batchId: text('batch_id')
      .notNull()
      .references(() => hrPayrollPaymentBatch.id),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    beneficiaryId: text('beneficiary_id')
      .notNull()
      .references(() => hrBankBeneficiary.id),
    employeeName: text('employee_name').notNull(),
    bankBic: text('bank_bic').notNull(),
    accountMasked: text('account_masked').notNull(),
    amountCents: integer('amount_cents').notNull(),
    status: text('status').notNull().default('reserved'),
    paymentId: text('payment_id').references(() => hrPayment.id),
    paidOn: text('paid_on'),
    bankReference: text('bank_reference'),
    resultEvidence: text('result_evidence'),
    reconciledAt: integer('reconciled_at'),
    reconciledBy: text('reconciled_by'),
    // Set when status becomes 'released': batch cancellation, a bank rejection of
    // this item, or a bank return of a posted payment.
    releaseDisposition: text('release_disposition'),
    releaseReason: text('release_reason'),
    releaseEvidence: text('release_evidence'),
    releasedAt: integer('released_at'),
    releasedBy: text('released_by'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_bank_item_batch_payroll').on(t.batchId, t.payrollId),
    index('hr_bank_item_payroll').on(t.companyId, t.payrollId, t.status),
    check('hr_bank_item_amount', sql`${t.amountCents} > 0`),
    uniqueIndex('hr_bank_item_payment').on(t.paymentId),
    check(
      'hr_bank_item_status',
      sql`${t.status} in ('reserved','released','posted')`
    ),
    check(
      'hr_bank_item_release_disposition',
      sql`${t.releaseDisposition} is null or ${t.releaseDisposition} in ('batch_cancelled','bank_rejected','bank_returned')`
    ),
    index('hr_bank_item_bank_reference').on(t.companyId, t.bankReference),
  ]
);

export const hrBankExportArtifact = sqliteTable(
  'hr_bank_export_artifact',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    batchId: text('batch_id')
      .notNull()
      .references(() => hrPayrollPaymentBatch.id),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    formatId: text('format_id').notNull(),
    formatVersion: text('format_version').notNull(),
    recordCount: integer('record_count').notNull(),
    totalAmountCents: integer('total_amount_cents').notNull(),
    checksum: text('checksum').notNull(),
    fileReservationKey: text('file_reservation_key'),
    contentEncrypted: text('content_encrypted').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_bank_artifact_batch').on(t.batchId),
    uniqueIndex('hr_bank_artifact_file_reservation').on(t.fileReservationKey),
  ]
);

export type HrBankProfile = typeof hrBankProfile.$inferSelect;
export type HrBankBeneficiary = typeof hrBankBeneficiary.$inferSelect;
export type HrPayrollPaymentBatch = typeof hrPayrollPaymentBatch.$inferSelect;
export type HrPayrollPaymentItem = typeof hrPayrollPaymentItem.$inferSelect;
export type HrBankExportArtifact = typeof hrBankExportArtifact.$inferSelect;
