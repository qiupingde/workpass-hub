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
import { hrPayroll } from './hr-operations-schema';
import {
  hrPayrollComponentAllocation,
  hrPayrollMonthComponent,
} from './hr-payroll-window-schema';

const owner = () => ({
  companyId: text('company_id')
    .notNull()
    .references(() => hrCompany.id),
  personId: text('person_id')
    .notNull()
    .references(() => hrPerson.id),
});
const meta = () => ({
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  createdBy: text('created_by').notNull(),
});

/** Created only with the first approved revaluation. Its original/advance identity never changes. */
export const hrPayrollLineage = sqliteTable(
  'hr_payroll_lineage',
  {
    id: text('id').primaryKey(),
    ...owner(),
    originalPayrollId: text('original_payroll_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayroll.id),
    originalFingerprint: text('original_fingerprint').notNull(),
    earnedCents: integer('earned_cents').notNull(),
    settledAdvanceCents: integer('settled_advance_cents').notNull(),
    returnedCents: integer('returned_cents').notNull().default(0),
    recoverableCents: integer('recoverable_cents').notNull().default(0),
    valuationsJson: text('valuations_json').notNull(),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_lineage_original').on(
      t.companyId,
      t.originalPayrollId
    ),
    check(
      'hr_payroll_lineage_money',
      sql`${t.earnedCents} between 0 and 100000000 and ${t.settledAdvanceCents} between 0 and 100000000 and ${t.returnedCents} between 0 and 3100000000 and ${t.recoverableCents} between 0 and 3100000000`
    ),
    check(
      'hr_payroll_lineage_json',
      sql`json_valid(${t.valuationsJson}) and json_type(${t.valuationsJson})='array'`
    ),
    check(
      'hr_payroll_lineage_version',
      sql`${t.version}>0 and length(${t.originalFingerprint})=64`
    ),
  ]
);

export const hrPayrollAdjustment = sqliteTable(
  'hr_payroll_adjustment',
  {
    id: text('id').primaryKey(),
    ...owner(),
    originalPayrollId: text('original_payroll_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayroll.id),
    lineageId: text('lineage_id').references(() => hrPayrollLineage.id),
    kind: text('kind').notNull().default('revaluation'),
    status: text('status').notNull().default('draft'),
    postingMonth: text('posting_month').notNull(),
    scheduledPayOn: text('scheduled_pay_on').notNull(),
    currentCalculationId: text('current_calculation_id').references(
      (): AnySQLiteColumn => hrPayrollAdjustmentCalculation.id
    ),
    approvedAt: integer('approved_at'),
    approvedBy: text('approved_by'),
    cancelledAt: integer('cancelled_at'),
    cancelReason: text('cancel_reason'),
    ...meta(),
  },
  (t) => [
    index('hr_payroll_adjustment_person').on(
      t.companyId,
      t.personId,
      t.postingMonth
    ),
    index('hr_payroll_adjustment_original').on(
      t.companyId,
      t.originalPayrollId,
      t.status
    ),
    check('hr_payroll_adjustment_kind', sql`${t.kind}='revaluation'`),
    check(
      'hr_payroll_adjustment_status',
      sql`(${t.status}='draft' and ${t.approvedAt} is null and ${t.lineageId} is null and ${t.cancelledAt} is null) or (${t.status}='approved' and ${t.approvedAt} is not null and ${t.approvedBy} is not null and ${t.lineageId} is not null and ${t.cancelledAt} is null) or (${t.status}='cancelled' and ${t.approvedAt} is null and ${t.lineageId} is null and ${t.cancelledAt} is not null and length(${t.cancelReason})>0)`
    ),
    check(
      'hr_payroll_adjustment_dates',
      sql`length(${t.postingMonth})=7 and ${t.postingMonth}>='2000-01' and ${t.postingMonth}<='2199-12' and date(${t.postingMonth}||'-01','+0 days') is not null and strftime('%Y-%m',date(${t.postingMonth}||'-01'))=${t.postingMonth} and length(${t.scheduledPayOn})=10 and ${t.scheduledPayOn}>='2000-01-01' and ${t.scheduledPayOn}<='2199-12-31' and date(${t.scheduledPayOn},'+0 days') is not null and date(${t.scheduledPayOn},'+0 days')=${t.scheduledPayOn}`
    ),
  ]
);

export const hrPayrollAdjustmentCalculation = sqliteTable(
  'hr_payroll_adjustment_calculation',
  {
    id: text('id').primaryKey(),
    ...owner(),
    caseId: text('case_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayrollAdjustment.id),
    revision: integer('revision').notNull(),
    sourceFingerprint: text('source_fingerprint').notNull(),
    intentFingerprint: text('intent_fingerprint').notNull(),
    inputJson: text('input_json').notNull(),
    resultJson: text('result_json').notNull(),
    valuationJson: text('valuation_json').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_adjustment_calc_revision').on(
      t.companyId,
      t.caseId,
      t.revision
    ),
    check(
      'hr_payroll_adjustment_calc_json',
      sql`json_valid(${t.inputJson}) and json_valid(${t.resultJson}) and json_valid(${t.valuationJson})`
    ),
    check(
      'hr_payroll_adjustment_calc_meta',
      sql`${t.revision}>0 and length(${t.sourceFingerprint})=64 and length(${t.intentFingerprint})=64`
    ),
  ]
);

/** Effective unpaid liability; the payroll's original net/paid columns keep their original meaning. */
export const hrPayrollObligation = sqliteTable(
  'hr_payroll_obligation',
  {
    id: text('id').primaryKey(),
    ...owner(),
    lineageId: text('lineage_id')
      .notNull()
      .references(() => hrPayrollLineage.id),
    payrollId: text('payroll_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayroll.id),
    caseId: text('case_id').references(() => hrPayrollAdjustment.id),
    sequence: integer('sequence').notNull(),
    balanceCents: integer('balance_cents').notNull(),
    releasedCents: integer('released_cents').notNull().default(0),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_obligation_payroll').on(t.companyId, t.payrollId),
    uniqueIndex('hr_payroll_obligation_sequence').on(
      t.companyId,
      t.lineageId,
      t.sequence
    ),
    check(
      'hr_payroll_obligation_balance',
      sql`${t.balanceCents} between 0 and 100000000 and ${t.releasedCents} between 0 and 3100000000 and ${t.sequence}>=0 and ${t.version}>0`
    ),
  ]
);

/** Whole-lineage before/after proof of each economic, cash or bank transition. */
export const hrPayrollObligationEvent = sqliteTable(
  'hr_payroll_obligation_event',
  {
    id: text('id').primaryKey(),
    ...owner(),
    lineageId: text('lineage_id')
      .notNull()
      .references(() => hrPayrollLineage.id),
    lineageVersion: integer('lineage_version').notNull(),
    kind: text('kind').notNull(),
    referenceId: text('reference_id').notNull(),
    beforeJson: text('before_json').notNull(),
    afterJson: text('after_json').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_obligation_event_revision').on(
      t.companyId,
      t.lineageId,
      t.lineageVersion
    ),
    check(
      'hr_payroll_obligation_event_json',
      sql`json_valid(${t.beforeJson}) and json_type(${t.beforeJson})='object' and json_valid(${t.afterJson}) and json_type(${t.afterJson})='object' and ${t.lineageVersion}>0 and length(${t.referenceId}) between 1 and 100 and ${t.kind} in ('revaluation','payment.create','payment.reverse','bank.reserve','bank.release','bank.settle','bank.reopen','cashReturn.create','cashReturn.reverse')`
    ),
  ]
);

export const hrPayrollCashReturn = sqliteTable(
  'hr_payroll_cash_return',
  {
    id: text('id').primaryKey(),
    ...owner(),
    lineageId: text('lineage_id')
      .notNull()
      .references(() => hrPayrollLineage.id),
    caseId: text('case_id')
      .notNull()
      .references(() => hrPayrollAdjustment.id),
    kind: text('kind').notNull(),
    amountCents: integer('amount_cents').notNull(),
    occurredOn: text('occurred_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('posted'),
    reversesId: text('reverses_id').references(
      (): AnySQLiteColumn => hrPayrollCashReturn.id
    ),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_cash_return_reversal').on(
      t.companyId,
      t.reversesId
    ),
    index('hr_payroll_cash_return_lineage').on(
      t.companyId,
      t.lineageId,
      t.createdAt
    ),
    check(
      'hr_payroll_cash_return_details',
      sql`length(${t.occurredOn})=10 and ${t.occurredOn}>='2000-01-01' and ${t.occurredOn}<='2199-12-31' and date(${t.occurredOn},'+0 days') is not null and date(${t.occurredOn},'+0 days')=${t.occurredOn} and ${t.method} in ('cash','bank_transfer','other') and length(trim(${t.reason})) between 1 and 2000`
    ),
    check(
      'hr_payroll_cash_return_amount',
      sql`${t.amountCents}>0 and ${t.amountCents}<=100000000 and ${t.version}>0`
    ),
    check(
      'hr_payroll_cash_return_kind',
      sql`(${t.kind}='cash_return' and ${t.reversesId} is null and ${t.status} in ('posted','reversed')) or (${t.kind}='cash_return_reversal' and ${t.reversesId} is not null and ${t.reversesId}<>${t.id} and ${t.status}='posted')`
    ),
  ]
);

export const hrPayrollAdjustmentPublication = sqliteTable(
  'hr_payroll_adjustment_publication',
  {
    id: text('id').primaryKey(),
    ...owner(),
    caseId: text('case_id')
      .notNull()
      .references(() => hrPayrollAdjustment.id),
    calculationId: text('calculation_id')
      .notNull()
      .references(() => hrPayrollAdjustmentCalculation.id),
    revision: integer('revision').notNull(),
    contentVersion: text('content_version').notNull(),
    status: text('status').notNull().default('published'),
    publishedAt: integer('published_at').notNull(),
    withdrawnAt: integer('withdrawn_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawalReason: text('withdrawal_reason'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_adjustment_pub_revision').on(
      t.companyId,
      t.caseId,
      t.revision
    ),
    uniqueIndex('hr_payroll_adjustment_pub_active')
      .on(t.companyId, t.caseId)
      .where(sql`${t.status}='published'`),
    check(
      'hr_payroll_adjustment_pub_state',
      sql`(${t.status}='published' and ${t.withdrawnAt} is null) or (${t.status}='withdrawn' and ${t.withdrawnAt} is not null and ${t.withdrawnBy} is not null)`
    ),
    check(
      'hr_payroll_adjustment_pub_meta',
      sql`${t.revision}>0 and ${t.version}>0 and length(${t.contentVersion})=64`
    ),
  ]
);

export const hrPayrollAdjustmentAcknowledgement = sqliteTable(
  'hr_payroll_adjustment_acknowledgement',
  {
    id: text('id').primaryKey(),
    ...owner(),
    caseId: text('case_id')
      .notNull()
      .references(() => hrPayrollAdjustment.id),
    publicationId: text('publication_id')
      .notNull()
      .references(() => hrPayrollAdjustmentPublication.id),
    publicationVersion: integer('publication_version').notNull(),
    contentVersion: text('content_version').notNull(),
    userId: text('user_id').notNull(),
    membershipId: text('membership_id').notNull(),
    acknowledgedAt: integer('acknowledged_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_adjustment_ack_once').on(
      t.companyId,
      t.publicationId,
      t.personId
    ),
    check(
      'hr_payroll_adjustment_ack_meta',
      sql`${t.publicationVersion}>0 and length(${t.contentVersion})=64`
    ),
  ]
);

/** Common signed event chain for regular allocations/reversals and later rate revaluations. */
export const hrPayrollValuationEvent = sqliteTable(
  'hr_payroll_valuation_event',
  {
    id: text('id').primaryKey(),
    ...owner(),
    componentId: text('component_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayrollMonthComponent.id),
    headVersion: integer('head_version').notNull(),
    kind: text('kind').notNull(),
    predecessorId: text('predecessor_id').references(
      (): AnySQLiteColumn => hrPayrollValuationEvent.id
    ),
    legacyAllocationId: text('legacy_allocation_id').references(
      () => hrPayrollComponentAllocation.id
    ),
    caseId: text('case_id').references(() => hrPayrollAdjustment.id),
    payrollId: text('payroll_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayroll.id),
    signedCents: integer('signed_cents').notNull(),
    eventJson: text('event_json').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_valuation_revision').on(
      t.companyId,
      t.componentId,
      t.headVersion
    ),
    check(
      'hr_payroll_valuation_kind',
      sql`${t.kind} in ('allocation','reversal','revaluation','source_month_anchor')`
    ),
    check(
      'hr_payroll_valuation_json',
      sql`json_valid(${t.eventJson}) and ${t.headVersion}>0 and ${t.signedCents} between -3100000000 and 3100000000`
    ),
  ]
);
