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
import { hrLeaveEntitlementAccount } from './hr-leave-entitlement-schema';
import { hrLeaveRequest } from './hr-leave-schema';

const versioned = () => ({
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => hrCompany.id),
  key: text('key').notNull(),
  revision: integer('revision').notNull(),
  version: integer('version').notNull().default(1),
  status: text('status').notNull().default('draft'),
  isCurrent: integer('is_current', { mode: 'boolean' })
    .notNull()
    .default(false),
  definitionJson: text('definition_json').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  createdBy: text('created_by').notNull(),
});
export const hrLeaveWorkflow = sqliteTable(
  'hr_leave_workflow',
  versioned(),
  (t) => [
    uniqueIndex('hr_leave_workflow_revision').on(
      t.companyId,
      t.key,
      t.revision
    ),
    uniqueIndex('hr_leave_workflow_current')
      .on(t.companyId)
      .where(sql`is_current = 1`),
    check(
      'hr_leave_workflow_status',
      sql`${t.status} in ('draft','published')`
    ),
  ]
);
export const hrLeavePolicy = sqliteTable(
  'hr_leave_policy',
  { ...versioned(), code: text('code').notNull() },
  (t) => [
    uniqueIndex('hr_leave_policy_revision').on(t.companyId, t.key, t.revision),
    uniqueIndex('hr_leave_policy_current')
      .on(t.companyId, t.code)
      .where(sql`is_current = 1`),
    check('hr_leave_policy_status', sql`${t.status} in ('draft','published')`),
  ]
);
export const hrLeaveCalendar = sqliteTable('hr_leave_calendar', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => hrCompany.id),
  definitionJson: text('definition_json').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: integer('updated_at').notNull(),
});
export const hrLeaveBalance = sqliteTable(
  'hr_leave_balance',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    policyKey: text('policy_key').notNull(),
    year: integer('year').notNull(),
    grantedMinutes: integer('granted_minutes').notNull().default(0),
    accruedMinutes: integer('accrued_minutes').notNull().default(0),
    adjustedMinutes: integer('adjusted_minutes').notNull().default(0),
    reservedMinutes: integer('reserved_minutes').notNull().default(0),
    usedMinutes: integer('used_minutes').notNull().default(0),
    accruedThrough: integer('accrued_through').notNull().default(0),
    annualGranted: integer('annual_granted', { mode: 'boolean' })
      .notNull()
      .default(false),
    version: integer('version').notNull().default(1),
    updatedAt: integer('updated_at').notNull(),
    closedAt: integer('closed_at'),
    closedToAccountId: text('closed_to_account_id').references(
      () => hrLeaveEntitlementAccount.id
    ),
    closureSnapshotJson: text('closure_snapshot_json'),
  },
  (t) => [
    uniqueIndex('hr_leave_balance_person_policy_year').on(
      t.companyId,
      t.personId,
      t.policyKey,
      t.year
    ),
    check(
      'hr_leave_balance_nonnegative_usage',
      sql`${t.reservedMinutes}>=0 and ${t.usedMinutes}>=0 and ${t.grantedMinutes}>=0 and ${t.accruedMinutes}>=0`
    ),
    check(
      'hr_leave_balance_closed',
      // Match migration 0011's ADD COLUMN constraint exactly so a canonical
      // schema push does not unnecessarily rebuild this referenced table.
      sql`(closed_at is null and closed_to_account_id is null and closure_snapshot_json is null) or (closed_at is not null and closed_to_account_id is not null and closure_snapshot_json is not null and json_valid(closure_snapshot_json))`
    ),
  ]
);
export const hrLeaveLedger = sqliteTable(
  'hr_leave_ledger',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    balanceId: text('balance_id')
      .notNull()
      .references(() => hrLeaveBalance.id),
    eventKey: text('event_key').notNull(),
    kind: text('kind').notNull(),
    minutes: integer('minutes').notNull(),
    reason: text('reason').notNull(),
    requestId: text('request_id').references(() => hrLeaveRequest.id),
    actorId: text('actor_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_ledger_event').on(t.companyId, t.eventKey),
    index('hr_leave_ledger_balance').on(t.balanceId, t.createdAt),
  ]
);
export const hrLeaveManagedRequest = sqliteTable(
  'hr_leave_managed_request',
  {
    requestId: text('request_id')
      .primaryKey()
      .references(() => hrLeaveRequest.id),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    policyId: text('policy_id')
      .notNull()
      .references(() => hrLeavePolicy.id),
    policyKey: text('policy_key').notNull(),
    policyName: text('policy_name').notNull(),
    workflowId: text('workflow_id').references(() => hrLeaveWorkflow.id),
    balanceId: text('balance_id').references(() => hrLeaveBalance.id),
    fundingKind: text('funding_kind').notNull().default('legacy_aggregate'),
    entitlementAccountId: text('entitlement_account_id').references(
      () => hrLeaveEntitlementAccount.id
    ),
    fundingQuantityTicks: integer('funding_quantity_ticks'),
    fundingUnit: text('funding_unit'),
    fundingScale: integer('funding_scale'),
    currentStep: integer('current_step').notNull().default(0),
    stepCount: integer('step_count').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    // Roster charging remains closed until the source, payroll and attendance
    // contracts can be released together. Existing rows are fixed calendar.
    calculationMode: text('calculation_mode').notNull().default('fixed'),
    unit: text('unit').notNull(),
    year: integer('year').notNull(),
    snapshotJson: text('snapshot_json').notNull(),
  },
  (t) => [
    index('hr_leave_managed_company').on(t.companyId),
    // Unqualified column names on purpose: migration 0011 rebuilds this table
    // as __new_hr_leave_managed_request and renames it. A table-qualified
    // CHECK (drizzle's default for ${t.column}) would keep the temporary name
    // and SQLite 3.54 rejects the RENAME. Keep this text identical to 0011.
    check('hr_leave_managed_minutes', sql`"duration_minutes">0`),
    check('hr_leave_managed_calculation_mode', sql`"calculation_mode"='fixed'`),
    check(
      'hr_leave_managed_funding',
      sql`("funding_kind"='legacy_aggregate' and "balance_id" is not null and "entitlement_account_id" is null and "funding_quantity_ticks" is null and "funding_unit" is null and "funding_scale" is null) or ("funding_kind"='entitlement_lots' and "balance_id" is null and "entitlement_account_id" is not null and "funding_quantity_ticks" is not null and "funding_quantity_ticks">0 and "funding_unit" is not null and "funding_scale" is not null and (("funding_unit"='minute' and "funding_scale"=1) or ("funding_unit"='day' and "funding_scale"=2)))`
    ),
  ]
);
export const hrLeaveSegment = sqliteTable(
  'hr_leave_segment',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    date: text('date').notNull(),
    // Reserved for the actual shift business date; never infer it from date.
    businessDate: text('business_date'),
    startMinute: integer('start_minute').notNull(),
    endMinute: integer('end_minute').notNull(),
    chargeMinutes: integer('charge_minutes').notNull(),
  },
  (t) => [
    index('hr_leave_segment_dates').on(t.companyId, t.date),
    uniqueIndex('hr_leave_segment_request_date')
      .on(t.requestId, t.date)
      .where(sql`"business_date" is null`),
    uniqueIndex('hr_leave_segment_request_date_start').on(
      t.requestId,
      t.date,
      t.startMinute
    ),
    check(
      'hr_leave_segment_business_date_disabled',
      sql`"business_date" is null`
    ),
    check(
      'hr_leave_segment_interval',
      sql`${t.startMinute}>=0 and ${t.endMinute}<=1440 and ${t.endMinute}>${t.startMinute} and ${t.chargeMinutes}>0`
    ),
  ]
);
// This proof is reserved for a future roster release. The production
// migration additionally installs immutable and tenant/mode guard triggers.
export const hrLeaveRosterSourceProof = sqliteTable(
  'hr_leave_roster_source_proof',
  {
    requestId: text('request_id')
      .primaryKey()
      .references(() => hrLeaveManagedRequest.requestId),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    snapshotJson: text('snapshot_json').notNull(),
  }
);
export const hrLeaveApprovalTask = sqliteTable(
  'hr_leave_approval_task',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    stepIndex: integer('step_index').notNull(),
    userId: text('user_id').notNull(),
    userName: text('user_name').notNull(),
    selectorKind: text('selector_kind').notNull(),
    decision: text('decision').notNull().default('pending'),
    reason: text('reason').notNull().default(''),
    decidedAt: integer('decided_at'),
  },
  (t) => [
    uniqueIndex('hr_leave_task_user_step').on(
      t.requestId,
      t.stepIndex,
      t.userId
    ),
    index('hr_leave_task_user').on(t.companyId, t.userId, t.decision),
    check(
      'hr_leave_task_decision',
      sql`${t.decision} in ('pending','approved','rejected')`
    ),
  ]
);

/** Additive storage for future leave reassignment; no write path is enabled yet. */
export const hrLeaveTaskReassignment = sqliteTable(
  'hr_leave_task_reassignment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    requestId: text('request_id')
      .notNull()
      .references(() => hrLeaveRequest.id),
    stepIndex: integer('step_index').notNull(),
    fromTaskId: text('from_task_id')
      .notNull()
      .references(() => hrLeaveApprovalTask.id),
    toTaskId: text('to_task_id')
      .notNull()
      .references(() => hrLeaveApprovalTask.id),
    actorId: text('actor_id').notNull(),
    reason: text('reason').notNull(),
    requestVersion: integer('request_version').notNull(),
    requestKey: text('request_key').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_leave_reassignment_from').on(t.fromTaskId),
    uniqueIndex('hr_leave_reassignment_to').on(t.toTaskId),
    uniqueIndex('hr_leave_reassignment_version').on(
      t.companyId,
      t.requestId,
      t.requestVersion
    ),
    uniqueIndex('hr_leave_reassignment_key').on(
      t.companyId,
      t.actorId,
      t.requestKey
    ),
    index('hr_leave_reassignment_request').on(
      t.companyId,
      t.requestId,
      t.stepIndex
    ),
    check(
      'hr_leave_reassignment_valid',
      sql`${t.fromTaskId} <> ${t.toTaskId} and ${t.stepIndex} between 0 and 4 and ${t.requestVersion}>0 and length(trim(${t.reason})) between 1 and 1000 and length(${t.requestKey}) between 8 and 120 and ${t.createdAt}>0`
    ),
  ]
);
