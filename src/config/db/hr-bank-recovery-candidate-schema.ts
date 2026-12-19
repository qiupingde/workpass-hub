/** Test-only tables installed solely by candidate migration 0057. */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const hrBankInflightReviewCandidate = sqliteTable(
  'hr_bank_inflight_review_candidate',
  {
    companyId: text('company_id').notNull(),
    batchId: text('batch_id').notNull(),
    itemId: text('item_id').notNull(),
    payrollId: text('payroll_id').notNull(),
    personId: text('person_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    itemVersion: integer('item_version').notNull(),
    modeVersion: integer('mode_version').notNull(),
    snapshotEncrypted: text('snapshot_encrypted').notNull(),
    artifactId: text('artifact_id').notNull(),
    artifactChecksum: text('artifact_checksum').notNull(),
    artifactEncrypted: text('artifact_encrypted').notNull(),
    batchCreator: text('batch_creator').notNull(),
    artifactCreator: text('artifact_creator').notNull(),
  }
);
export const hrBankRecoveryReviewCandidate = sqliteTable(
  'hr_bank_recovery_review_candidate',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    batchId: text('batch_id').notNull(),
    itemId: text('item_id').notNull(),
    payrollId: text('payroll_id').notNull(),
    personId: text('person_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    itemVersion: integer('item_version').notNull(),
    modeVersion: integer('mode_version').notNull(),
    paidOn: text('paid_on').notNull(),
    bankReference: text('bank_reference').notNull(),
    evidenceReference: text('evidence_reference').notNull(),
    submissionActor: text('submission_actor').notNull(),
    submissionReference: text('submission_reference').notNull(),
    submissionEvidence: text('submission_evidence').notNull(),
    submissionAt: integer('submission_at').notNull(),
    makerId: text('maker_id').notNull(),
    makerMembershipId: text('maker_membership_id').notNull(),
    makerRole: text('maker_role').notNull(),
    status: text('status').notNull(),
    version: integer('version').notNull(),
    checkerId: text('checker_id'),
    paymentId: text('payment_id'),
    reason: text('reason'),
    createdAt: integer('created_at').notNull(),
  }
);
