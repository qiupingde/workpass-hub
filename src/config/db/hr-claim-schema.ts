import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const claimPolicy = sqliteTable(
  'hr_claim_policy',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    category: text('category').notNull(),
    revision: integer('revision').notNull(),
    definitionJson: text('definition_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_policy_revision').on(
      t.companyId,
      t.category,
      t.revision
    ),
  ]
);
export const claimCategory = sqliteTable(
  'hr_claim_category',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    category: text('category').notNull(),
    policyId: text('policy_id').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [uniqueIndex('hr_claim_category_company').on(t.companyId, t.category)]
);
export const claimRequest = sqliteTable(
  'hr_claim_request',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    personId: text('person_id').notNull(),
    applicantUserId: text('applicant_user_id').notNull(),
    createdBy: text('created_by').notNull(),
    policyId: text('policy_id').notNull(),
    category: text('category').notNull(),
    version: integer('version').notNull(),
    status: text('status').notNull(),
    draftJson: text('draft_json').notNull(),
    displaySnapshotJson: text('display_snapshot_json'),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    bucketMonth: text('bucket_month').notNull(),
    reservationJson: text('reservation_json').notNull().default('[]'),
    paidCents: integer('paid_cents').notNull().default(0),
    allocatedCents: integer('allocated_cents').notNull().default(0),
    predecessorId: text('predecessor_id'),
    reason: text('reason').notNull().default(''),
    submittedAt: integer('submitted_at'),
    reviewedBy: text('reviewed_by'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_claim_request_person').on(t.companyId, t.personId, t.createdAt),
    check(
      'hr_claim_money',
      sql`${t.amountCents}>0 AND ${t.paidCents}>=0 AND ${t.allocatedCents}>=0 AND ${t.paidCents}+${t.allocatedCents}<=${t.amountCents}`
    ),
    check(
      'hr_claim_status',
      sql`${t.status} IN ('draft','submitted','approved','rejected','withdrawn','partially_paid','paid')`
    ),
  ]
);
export const claimQuota = sqliteTable(
  'hr_claim_quota',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    personId: text('person_id').notNull(),
    category: text('category').notNull(),
    bucket: text('bucket').notNull(),
    reservedCents: integer('reserved_cents').notNull().default(0),
    spentCents: integer('spent_cents').notNull().default(0),
  },
  (t) => [
    uniqueIndex('hr_claim_quota_bucket').on(
      t.companyId,
      t.personId,
      t.category,
      t.bucket
    ),
    check(
      'hr_claim_quota_positive',
      sql`${t.reservedCents}>=0 AND ${t.spentCents}>=0`
    ),
  ]
);
export const claimLedger = sqliteTable(
  'hr_claim_ledger',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    quotaId: text('quota_id').notNull(),
    action: text('action').notNull(),
    reservedDelta: integer('reserved_delta').notNull(),
    spentDelta: integer('spent_delta').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_ledger_once').on(
      t.companyId,
      t.requestId,
      t.quotaId,
      t.action
    ),
  ]
);
export const claimReceiptSignal = sqliteTable(
  'hr_claim_receipt_signal',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    receiptIndex: integer('receipt_index').notNull(),
    numberDigest: text('number_digest'),
    amountDateDigest: text('amount_date_digest').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_receipt_position').on(
      t.companyId,
      t.requestId,
      t.receiptIndex
    ),
    index('hr_claim_receipt_number').on(t.companyId, t.numberDigest),
    index('hr_claim_receipt_amount_date').on(t.companyId, t.amountDateDigest),
  ]
);
export const claimAttachment = sqliteTable(
  'hr_claim_attachment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    mimeType: text('mime_type').notNull(),
    bytes: integer('bytes').notNull(),
    state: text('state').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('hr_claim_attachment_hash').on(t.companyId, t.sha256),
    uniqueIndex('hr_claim_attachment_storage').on(t.companyId, t.storageKey),
  ]
);
export const claimUpload = sqliteTable(
  'hr_claim_upload',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    clientUploadId: text('client_upload_id').notNull(),
    storageKey: text('storage_key').notNull(),
    sha256: text('sha256').notNull(),
    mimeType: text('mime_type').notNull(),
    bytes: integer('bytes').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_upload_idempotency').on(
      t.companyId,
      t.ownerUserId,
      t.clientUploadId
    ),
  ]
);
export const claimOperation = sqliteTable(
  'hr_claim_operation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    operationKey: text('operation_key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    requestId: text('request_id').notNull(),
    resultJson: text('result_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_operation_key').on(
      t.companyId,
      t.actorUserId,
      t.operationKey
    ),
  ]
);
export const claimAudit = sqliteTable(
  'hr_claim_audit',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    action: text('action').notNull(),
    version: integer('version').notNull(),
    reason: text('reason').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_audit_version').on(
      t.companyId,
      t.requestId,
      t.version
    ),
  ]
);
export const claimOutbox = sqliteTable(
  'hr_claim_outbox',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    eventKey: text('event_key').notNull(),
    kind: text('kind').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('hr_claim_event_once').on(t.companyId, t.eventKey)]
);
export const claimPaymentAllocation = sqliteTable(
  'hr_claim_payment_allocation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceId: text('source_id').notNull(),
    sourceVersion: integer('source_version').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    state: text('state').notNull(),
    evidenceId: text('evidence_id'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_payment_source').on(
      t.companyId,
      t.requestId,
      t.sourceKind,
      t.sourceId
    ),
    check('hr_claim_payment_positive', sql`${t.amountCents}>0`),
    check(
      'hr_claim_payment_state',
      sql`${t.state} IN ('reserved','paid','released')`
    ),
  ]
);
export type ClaimRow = typeof claimRequest.$inferSelect;
export type AllocationRow = typeof claimPaymentAllocation.$inferSelect;
export const claimExpensePayment = sqliteTable(
  'hr_claim_expense_payment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    allocationId: text('allocation_id').notNull(),
    personId: text('person_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    paidOn: text('paid_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference').notNull(),
    evidence: text('evidence').notNull(),
    recordedBy: text('recorded_by').notNull(),
    status: text('status').notNull(),
    voidedBy: text('voided_by'),
    voidReason: text('void_reason'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_expense_allocation').on(t.companyId, t.allocationId),
    uniqueIndex('hr_claim_expense_reference').on(
      t.companyId,
      t.method,
      t.reference
    ),
    index('hr_claim_expense_request').on(t.companyId, t.requestId),
    check('hr_claim_expense_amount', sql`${t.amountCents}>0`),
    check('hr_claim_expense_status', sql`${t.status} IN ('recorded','void')`),
    check(
      'hr_claim_expense_method',
      sql`${t.method} IN ('bank_transfer','cash','other')`
    ),
  ]
);
export const claimPayrollCashEvent = sqliteTable(
  'hr_claim_payroll_cash_event',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestId: text('request_id').notNull(),
    allocationId: text('allocation_id').notNull(),
    payrollId: text('payroll_id').notNull(),
    paymentId: text('payment_id').notNull(),
    cashEntryId: text('cash_entry_id').notNull(),
    kind: text('kind').notNull(),
    amountCents: integer('amount_cents').notNull(),
    actorId: text('actor_id').notNull(),
    reason: text('reason').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_claim_payroll_cash_event_once').on(
      t.companyId,
      t.allocationId,
      t.paymentId,
      t.kind
    ),
    index('hr_claim_payroll_cash_event_request').on(t.companyId, t.requestId),
    check('hr_claim_payroll_cash_event_amount', sql`${t.amountCents}>0`),
    check(
      'hr_claim_payroll_cash_event_kind',
      sql`${t.kind} IN ('pay','reverse')`
    ),
  ]
);
