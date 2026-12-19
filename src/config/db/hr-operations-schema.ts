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

import { hrCompany, hrPerson, hrSite } from './hr-core-schema';
import { hrPayrollAdjustment } from './hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollPeriod,
} from './hr-payroll-settlement-schema';
import { hrPayrollWindow } from './hr-payroll-window-schema';

const meta = () => ({
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  createdBy: text('created_by').notNull(),
});

export const hrTimesheet = sqliteTable(
  'hr_timesheet',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    siteId: text('site_id')
      .notNull()
      .references(() => hrSite.id),
    date: text('date').notNull(),
    startTime: text('start_time'),
    endTime: text('end_time'),
    breakMinutes: integer('break_minutes').notNull().default(0),
    normalMinutes: integer('normal_minutes').notNull(),
    otMinutes: integer('ot_minutes').notNull().default(0),
    remark: text('remark').notNull().default(''),
    source: text('source').notNull().default('manual'),
    status: text('status').notNull().default('draft'),
    submittedBy: text('submitted_by'),
    submittedAt: integer('submitted_at'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewReason: text('review_reason'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_time_company_id').on(t.companyId, t.id),
    index('hr_time_person_site_date').on(
      t.companyId,
      t.personId,
      t.siteId,
      t.date
    ),
    index('hr_time_company_date').on(t.companyId, t.date),
    check(
      'hr_time_minutes',
      sql`${t.normalMinutes} >= 0 AND ${t.otMinutes} >= 0 AND ${t.normalMinutes} + ${t.otMinutes} <= 1440`
    ),
    check(
      'hr_time_break_minutes',
      sql`${t.breakMinutes} >= 0 AND ${t.breakMinutes} <= 1440`
    ),
  ]
);

export const hrAdvance = sqliteTable(
  'hr_advance',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    amountCents: integer('amount_cents').notNull(),
    allocatedCents: integer('allocated_cents').notNull().default(0),
    refundedCents: integer('refunded_cents').notNull().default(0),
    occurredOn: text('occurred_on').notNull(),
    disbursedOn: text('disbursed_on'),
    reason: text('reason').notNull(),
    status: text('status').notNull().default('draft'),
    currency: text('currency').notNull().default('SGD'),
    ...meta(),
  },
  (t) => [
    index('hr_advance_person').on(t.companyId, t.personId),
    check(
      'hr_advance_balance',
      sql`${t.amountCents} > 0 AND ${t.allocatedCents} >= 0 AND ${t.refundedCents} >= 0 AND ${t.allocatedCents} + ${t.refundedCents} <= ${t.amountCents}`
    ),
  ]
);

/** Immutable approval of one full advance, distinct from its cash movements. */
export const hrAdvanceApproval = sqliteTable(
  'hr_advance_approval',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    advanceId: text('advance_id')
      .notNull()
      .references(() => hrAdvance.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    occurredOn: text('occurred_on').notNull(),
    advanceReason: text('advance_reason').notNull(),
    advanceVersion: integer('advance_version').notNull(),
    approvedBy: text('approved_by').notNull(),
    approvedAt: integer('approved_at').notNull(),
    reason: text('reason').notNull(),
  },
  (t) => [uniqueIndex('hr_advance_approval_one').on(t.companyId, t.advanceId)]
);

export const hrPayroll = sqliteTable(
  'hr_payroll',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    period: text('period').notNull(),
    mode: text('mode').notNull().default('legacy_manual'),
    currentCalculationId: text('current_calculation_id').references(
      (): AnySQLiteColumn => hrPayrollCalculation.id
    ),
    periodControlId: text('period_control_id').references(
      (): AnySQLiteColumn => hrPayrollPeriod.id
    ),
    windowId: text('window_id').references(
      (): AnySQLiteColumn => hrPayrollWindow.id
    ),
    adjustmentCaseId: text('adjustment_case_id').references(
      (): AnySQLiteColumn => hrPayrollAdjustment.id
    ),
    replacesPayrollId: text('replaces_payroll_id'),
    grossCents: integer('gross_cents').notNull(),
    otherDeductionsCents: integer('other_deductions_cents')
      .notNull()
      .default(0),
    allocatedCents: integer('allocated_cents').notNull().default(0),
    paidCents: integer('paid_cents').notNull().default(0),
    bankReservedCents: integer('bank_reserved_cents').notNull().default(0),
    currency: text('currency').notNull().default('SGD'),
    status: text('status').notNull().default('draft'),
    notes: text('notes').notNull().default(''),
    linesJson: text('lines_json').notNull().default('[]'),
    snapshotJson: text('snapshot_json'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    ruleReviewNote: text('rule_review_note'),
    voidReason: text('void_reason'),
    ...meta(),
  },
  (t) => [
    index('hr_payroll_person_period').on(t.companyId, t.personId, t.period),
    uniqueIndex('hr_payroll_window_active')
      .on(t.companyId, t.windowId)
      .where(sql`${t.windowId} is not null and ${t.status}<>'void'`),
    check('hr_payroll_mode', sql`mode in ('legacy_manual','source')`),
    check(
      'hr_payroll_balance',
      sql`${t.grossCents} >= 0 AND ${t.otherDeductionsCents} >= 0 AND ${t.allocatedCents} >= 0 AND ${t.paidCents} >= 0 AND ${t.otherDeductionsCents} + ${t.allocatedCents} + ${t.paidCents} <= ${t.grossCents}`
    ),
    check(
      'hr_payroll_bank_reserved_balance',
      sql`${t.grossCents} >= 0 AND ${t.otherDeductionsCents} >= 0 AND ${t.allocatedCents} >= 0 AND ${t.paidCents} >= 0 AND ${t.bankReservedCents} >= 0 AND ${t.otherDeductionsCents} + ${t.allocatedCents} + ${t.paidCents} + ${t.bankReservedCents} <= ${t.grossCents}`
    ),
  ]
);

export const hrAllocation = sqliteTable(
  'hr_allocation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    advanceId: text('advance_id')
      .notNull()
      .references(() => hrAdvance.id),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    amountCents: integer('amount_cents').notNull(),
    status: text('status').notNull().default('reserved'),
    reversedAt: integer('reversed_at'),
    reversedBy: text('reversed_by'),
    reversalReason: text('reversal_reason'),
    ...meta(),
  },
  (t) => [
    index('hr_allocation_advance').on(t.companyId, t.advanceId),
    index('hr_allocation_payroll').on(t.companyId, t.payrollId),
    check('hr_allocation_amount', sql`${t.amountCents} > 0`),
  ]
);

// All cash movements are recorded separately from accrual/settlement.
// Reversals preserve original rows and link back via reversesPaymentId.
export const hrPayment = sqliteTable(
  'hr_payment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    advanceId: text('advance_id').references(() => hrAdvance.id),
    payrollId: text('payroll_id').references(() => hrPayroll.id),
    kind: text('kind').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('SGD'),
    paidOn: text('paid_on').notNull(),
    method: text('method').notNull(),
    reference: text('reference').notNull().default(''),
    reason: text('reason').notNull().default(''),
    status: text('status').notNull().default('posted'),
    reversesPaymentId: text('reverses_payment_id'),
    ...meta(),
  },
  (t) => [
    index('hr_payment_person').on(t.companyId, t.personId),
    uniqueIndex('hr_payment_reverses').on(t.reversesPaymentId),
    check('hr_payment_amount', sql`${t.amountCents} > 0`),
    check(
      'hr_payment_parent',
      sql`(${t.advanceId} IS NOT NULL AND ${t.payrollId} IS NULL) OR (${t.advanceId} IS NULL AND ${t.payrollId} IS NOT NULL)`
    ),
  ]
);

export const hrOperationReceipt = sqliteTable(
  'hr_operation_receipt',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    actorId: text('actor_id').notNull(),
    requestKey: text('request_key').notNull(),
    action: text('action').notNull(),
    fingerprint: text('fingerprint').notNull(),
    resultJson: text('result_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('hr_operation_request').on(t.companyId, t.requestKey)]
);

export type HrTimesheet = typeof hrTimesheet.$inferSelect;
export type HrAdvance = typeof hrAdvance.$inferSelect;
export type HrPayroll = typeof hrPayroll.$inferSelect;
export type HrAllocation = typeof hrAllocation.$inferSelect;
export type HrPayment = typeof hrPayment.$inferSelect;
