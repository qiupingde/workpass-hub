import { sql, type SQL } from 'drizzle-orm';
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
import { hrPayrollValuationEvent } from './hr-payroll-adjustment-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
} from './hr-payroll-settlement-schema';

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
const validDate = (v: AnySQLiteColumn): SQL =>
  sql`length(${v})=10 and ${v}>='2000-01-01' and ${v}<='2199-12-31' and date(${v},'+0 days') is not null and date(${v},'+0 days')=${v}`;
const validMonth = (v: AnySQLiteColumn): SQL =>
  sql`length(${v})=7 and ${v}>='2000-01' and ${v}<='2199-12' and date(${v}||'-01','+0 days') is not null and strftime('%Y-%m',date(${v}||'-01'))=${v}`;
const exactInteger = (v: AnySQLiteColumn, positive: boolean): SQL =>
  sql`length(${v}) between 1 and 80 and ${v} not glob '*[^0-9]*' and (${positive ? sql`${v}<>'0' and substr(${v},1,1)<>'0'` : sql`${v}='0' or substr(${v},1,1)<>'0'`})`;

/** A stable one-person regular-window chain. Existing monthly controls remain unchanged. */
export const hrPayrollWindow = sqliteTable(
  'hr_payroll_window',
  {
    id: text('id').primaryKey(),
    ...owner(),
    kind: text('kind').notNull().default('regular'),
    startOn: text('start_on').notNull(),
    endOn: text('end_on').notNull(),
    postingMonth: text('posting_month').notNull(),
    scheduledPayOn: text('scheduled_pay_on').notNull(),
    fixedAllowancePosting: text('fixed_allowance_posting').notNull(),
    timezone: text('timezone').notNull(),
    currentPayrollId: text('current_payroll_id').references(
      (): AnySQLiteColumn => hrPayroll.id
    ),
    ...meta(),
  },
  (t) => [
    index('hr_payroll_window_coverage').on(
      t.companyId,
      t.personId,
      t.startOn,
      t.endOn
    ),
    index('hr_payroll_window_posting').on(
      t.companyId,
      t.postingMonth,
      t.personId
    ),
    uniqueIndex('hr_payroll_window_current').on(
      t.companyId,
      t.currentPayrollId
    ),
    check(
      'hr_payroll_window_kind',
      sql`${t.kind}='regular' and ${t.fixedAllowancePosting}='month_end'`
    ),
    check(
      'hr_payroll_window_dates',
      sql`${validDate(t.startOn)} and ${validDate(t.endOn)} and ${validDate(t.scheduledPayOn)} and ${validMonth(t.postingMonth)} and ${t.endOn}>=${t.startOn} and julianday(${t.endOn})-julianday(${t.startOn}) between 0 and 30`
    ),
    check(
      'hr_payroll_window_meta',
      sql`${t.version}>0 and length(${t.timezone}) between 1 and 100`
    ),
  ]
);

/** Coordination only: every new or old regular coverage writer CASes affected months. */
export const hrPayrollWindowMonth = sqliteTable(
  'hr_payroll_window_month',
  {
    id: text('id').primaryKey(),
    ...owner(),
    naturalMonth: text('natural_month').notNull(),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_window_month_owner').on(
      t.companyId,
      t.personId,
      t.naturalMonth
    ),
    check('hr_payroll_window_month_date', validMonth(t.naturalMonth)),
    check('hr_payroll_window_month_version', sql`${t.version}>0`),
  ]
);

/** Exact cumulative values have their own 31 × per-payroll capacity, never Int32. */
export const hrPayrollMonthComponent = sqliteTable(
  'hr_payroll_month_component',
  {
    id: text('id').primaryKey(),
    ...owner(),
    naturalMonth: text('natural_month').notNull(),
    economicKey: text('economic_key').notNull(),
    currency: text('currency').notNull(),
    rounding: text('rounding').notNull(),
    exactNumerator: text('exact_numerator').notNull(),
    exactDenominator: text('exact_denominator').notNull(),
    allocatedCents: integer('allocated_cents').notNull(),
    lastActiveAllocationId: text('last_active_allocation_id').references(
      (): AnySQLiteColumn => hrPayrollComponentAllocation.id
    ),
    lastValuationEventId: text('last_valuation_event_id').references(
      (): AnySQLiteColumn => hrPayrollValuationEvent.id
    ),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_month_component_owner').on(
      t.companyId,
      t.personId,
      t.naturalMonth,
      t.economicKey
    ),
    check('hr_payroll_month_component_date', validMonth(t.naturalMonth)),
    check(
      'hr_payroll_month_component_exact',
      sql`${exactInteger(t.exactNumerator, false)} and ${exactInteger(t.exactDenominator, true)}`
    ),
    check(
      'hr_payroll_month_component_money',
      sql`${t.currency}='SGD' and ${t.rounding} in ('half_up','down','up') and ${t.allocatedCents} between 0 and 3100000000`
    ),
    check(
      'hr_payroll_month_component_meta',
      sql`${t.version}>0 and length(${t.economicKey}) between 1 and 200`
    ),
  ]
);

/** Append-only allocation and reversal facts; reversing never edits the original amount. */
export const hrPayrollComponentAllocation = sqliteTable(
  'hr_payroll_component_allocation',
  {
    id: text('id').primaryKey(),
    ...owner(),
    componentId: text('component_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayrollMonthComponent.id),
    windowId: text('window_id')
      .notNull()
      .references(() => hrPayrollWindow.id),
    payrollId: text('payroll_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayroll.id),
    calculationId: text('calculation_id')
      .notNull()
      .references(() => hrPayrollCalculation.id),
    lineId: text('line_id')
      .notNull()
      .references(() => hrPayrollCalculationLine.id),
    kind: text('kind').notNull(),
    headVersion: integer('head_version').notNull(),
    priorActiveAllocationId: text('prior_active_allocation_id').references(
      (): AnySQLiteColumn => hrPayrollComponentAllocation.id
    ),
    reversesId: text('reverses_id').references(
      (): AnySQLiteColumn => hrPayrollComponentAllocation.id
    ),
    amountCents: integer('amount_cents').notNull(),
    allocationJson: text('allocation_json').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_component_allocation_revision').on(
      t.companyId,
      t.componentId,
      t.headVersion
    ),
    uniqueIndex('hr_payroll_component_allocation_reverse').on(
      t.companyId,
      t.reversesId
    ),
    uniqueIndex('hr_payroll_component_allocation_once').on(
      t.companyId,
      t.payrollId,
      t.componentId,
      t.kind
    ),
    index('hr_payroll_component_allocation_payroll').on(
      t.companyId,
      t.payrollId,
      t.createdAt,
      t.id
    ),
    check(
      'hr_payroll_component_allocation_kind',
      sql`(${t.kind}='allocation' and ${t.reversesId} is null) or (${t.kind}='reversal' and ${t.reversesId} is not null and ${t.reversesId}<>${t.id})`
    ),
    check(
      'hr_payroll_component_allocation_money',
      sql`${t.headVersion}>0 and ${t.amountCents} between 0 and 100000000`
    ),
    check(
      'hr_payroll_component_allocation_json',
      sql`json_valid(${t.allocationJson}) and json_type(${t.allocationJson})='object'`
    ),
  ]
);
