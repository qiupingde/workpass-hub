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

/** Company-owned capability setting. A missing row is always disabled. */
export const hrPayrollClaimSetting = sqliteTable(
  'hr_payroll_claim_setting',
  {
    companyId: text('company_id')
      .primaryKey()
      .notNull()
      .references(() => hrCompany.id),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    version: integer('version').notNull(),
    updatedAt: integer('updated_at').notNull(),
    updatedBy: text('updated_by').notNull(),
  },
  (t) => [
    check('hr_payroll_claim_setting_enabled', sql`${t.enabled} in (0,1)`),
    check('hr_payroll_claim_setting_version', sql`${t.version}>0`),
    check('hr_payroll_claim_setting_updated', sql`${t.updatedAt}>0`),
  ]
);

export const hrPayrollPolicy = sqliteTable(
  'hr_payroll_policy',
  {
    id: text('id').primaryKey(),
    ...owner(),
    policyKey: text('policy_key').notNull(),
    revision: integer('revision').notNull(),
    status: text('status').notNull().default('draft'),
    effectiveFrom: text('effective_from').notNull(),
    effectiveUntil: text('effective_until'),
    definitionJson: text('definition_json').notNull(),
    publishedAt: integer('published_at'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_policy_person_revision').on(
      t.companyId,
      t.personId,
      t.revision
    ),
    uniqueIndex('hr_payroll_policy_key_revision').on(
      t.companyId,
      t.policyKey,
      t.revision
    ),
    index('hr_payroll_policy_selection').on(
      t.companyId,
      t.personId,
      t.status,
      t.effectiveFrom
    ),
    check('hr_payroll_policy_version', sql`${t.revision}>0 and ${t.version}>0`),
    check(
      'hr_payroll_policy_status',
      sql`(${t.status}='draft' and ${t.publishedAt} is null) or (${t.status}='published' and ${t.publishedAt} is not null)`
    ),
    check(
      'hr_payroll_policy_dates',
      sql`length(${t.effectiveFrom})=10 and ${t.effectiveFrom}>='2000-01-01' and ${t.effectiveFrom}<='2199-12-31' and date(${t.effectiveFrom},'+0 days') is not null and date(${t.effectiveFrom},'+0 days')=${t.effectiveFrom} and (${t.effectiveUntil} is null or (length(${t.effectiveUntil})=10 and date(${t.effectiveUntil},'+0 days') is not null and date(${t.effectiveUntil},'+0 days')=${t.effectiveUntil} and ${t.effectiveUntil}>=${t.effectiveFrom} and ${t.effectiveUntil}<='2199-12-31'))`
    ),
    check('hr_payroll_policy_json', sql`json_valid(${t.definitionJson})`),
  ]
);

export const hrPayrollPeriod = sqliteTable(
  'hr_payroll_period',
  {
    id: text('id').primaryKey(),
    ...owner(),
    period: text('period').notNull(),
    state: text('state').notNull(),
    currentPayrollId: text('current_payroll_id').references(
      (): AnySQLiteColumn => hrPayroll.id
    ),
    chainRevision: integer('chain_revision').notNull().default(0),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_payroll_period_owner').on(
      t.companyId,
      t.personId,
      t.period
    ),
    check(
      'hr_payroll_period_date',
      sql`length(${t.period})=7 and ${t.period}>='2000-01' and ${t.period}<='2199-12' and date(${t.period}||'-01','+0 days') is not null and strftime('%Y-%m',date(${t.period}||'-01'))=${t.period}`
    ),
    check(
      'hr_payroll_period_state',
      sql`(${t.state}='active' and ${t.currentPayrollId} is not null) or (${t.state} in ('open','reconciliation_required') and ${t.currentPayrollId} is null)`
    ),
    check(
      'hr_payroll_period_version',
      sql`${t.version}>0 and ${t.chainRevision}>=0`
    ),
  ]
);

export const hrPayrollCalculation = sqliteTable(
  'hr_payroll_calculation',
  {
    id: text('id').primaryKey(),
    ...owner(),
    payrollId: text('payroll_id')
      .notNull()
      .references((): AnySQLiteColumn => hrPayroll.id),
    revision: integer('revision').notNull(),
    sourceFingerprint: text('source_fingerprint').notNull(),
    intentFingerprint: text('intent_fingerprint').notNull(),
    inputJson: text('input_json').notNull(),
    sourceJson: text('source_json').notNull(),
    resultJson: text('result_json').notNull(),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_calculation_revision').on(
      t.companyId,
      t.payrollId,
      t.revision
    ),
    index('hr_payroll_calculation_person').on(
      t.companyId,
      t.personId,
      t.createdAt
    ),
    check('hr_payroll_calculation_revision_positive', sql`${t.revision}>0`),
    check(
      'hr_payroll_calculation_json',
      sql`json_valid(${t.inputJson}) and json_valid(${t.sourceJson}) and json_valid(${t.resultJson})`
    ),
    check(
      'hr_payroll_calculation_fingerprints',
      sql`length(${t.sourceFingerprint})=64 and length(${t.intentFingerprint})=64`
    ),
  ]
);

export const hrPayrollCalculationLine = sqliteTable(
  'hr_payroll_calculation_line',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    calculationId: text('calculation_id')
      .notNull()
      .references(() => hrPayrollCalculation.id),
    ordinal: integer('ordinal').notNull(),
    componentKey: text('component_key').notNull(),
    type: text('type').notNull(),
    category: text('category').notNull(),
    amountCents: integer('amount_cents').notNull(),
    lineJson: text('line_json').notNull(),
    sourceKeysJson: text('source_keys_json').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_line_ordinal').on(t.calculationId, t.ordinal),
    uniqueIndex('hr_payroll_line_component').on(
      t.calculationId,
      t.componentKey
    ),
    check(
      'hr_payroll_line_values',
      sql`${t.ordinal}>=0 and ${t.type} in ('earning','deduction') and ${t.amountCents}>=0 and ${t.amountCents}<=100000000`
    ),
    check(
      'hr_payroll_line_json',
      sql`json_valid(${t.lineJson}) and json_valid(${t.sourceKeysJson}) and json_type(${t.sourceKeysJson})='array'`
    ),
  ]
);

export const hrPayrollSourceClaim = sqliteTable(
  'hr_payroll_source_claim',
  {
    id: text('id').primaryKey(),
    ...owner(),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    calculationId: text('calculation_id')
      .notNull()
      .references(() => hrPayrollCalculation.id),
    componentKey: text('component_key').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceId: text('source_id').notNull(),
    sourceVersion: integer('source_version'),
    actualDate: text('actual_date').notNull(),
    groupKey: text('group_key'),
    wholeAllocationFingerprint: text('whole_allocation_fingerprint'),
    snapshotJson: text('snapshot_json').notNull(),
    status: text('status').notNull().default('active'),
    createdAt: integer('created_at').notNull(),
    releasedAt: integer('released_at'),
    releasedBy: text('released_by'),
  },
  (t) => [
    uniqueIndex('hr_payroll_claim_active')
      .on(t.companyId, t.personId, t.componentKey)
      .where(sql`${t.status}='active'`),
    index('hr_payroll_claim_group').on(
      t.companyId,
      t.personId,
      t.groupKey,
      t.status
    ),
    index('hr_payroll_claim_source').on(
      t.companyId,
      t.sourceKind,
      t.sourceId,
      t.status
    ),
    check(
      'hr_payroll_claim_state',
      sql`(${t.status}='active' and ${t.releasedAt} is null and ${t.releasedBy} is null) or (${t.status}='released' and ${t.releasedAt} is not null and ${t.releasedBy} is not null)`
    ),
    check(
      'hr_payroll_claim_group_complete',
      sql`(${t.groupKey} is null and ${t.wholeAllocationFingerprint} is null) or (${t.groupKey} is not null and ${t.wholeAllocationFingerprint} is not null and length(${t.wholeAllocationFingerprint})=64)`
    ),
    check(
      'hr_payroll_claim_date',
      sql`length(${t.actualDate})=10 and date(${t.actualDate},'+0 days') is not null and date(${t.actualDate},'+0 days')=${t.actualDate}`
    ),
    check('hr_payroll_claim_json', sql`json_valid(${t.snapshotJson})`),
  ]
);

export const hrPayrollPublication = sqliteTable(
  'hr_payroll_publication',
  {
    id: text('id').primaryKey(),
    ...owner(),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    calculationId: text('calculation_id')
      .notNull()
      .references(() => hrPayrollCalculation.id),
    revision: integer('revision').notNull(),
    version: integer('version').notNull().default(1),
    contentVersion: integer('content_version').notNull().default(1),
    status: text('status').notNull().default('published'),
    publishedAt: integer('published_at').notNull(),
    publishedBy: text('published_by').notNull(),
    withdrawnAt: integer('withdrawn_at'),
    withdrawnBy: text('withdrawn_by'),
    withdrawalReason: text('withdrawal_reason'),
  },
  (t) => [
    uniqueIndex('hr_payroll_publication_revision').on(
      t.companyId,
      t.payrollId,
      t.revision
    ),
    uniqueIndex('hr_payroll_publication_active')
      .on(t.companyId, t.payrollId)
      .where(sql`${t.status}='published'`),
    index('hr_payroll_publication_person').on(
      t.companyId,
      t.personId,
      t.publishedAt
    ),
    check(
      'hr_payroll_publication_versions',
      sql`${t.version}>0 and ${t.revision}>0 and ${t.contentVersion}>0`
    ),
    check(
      'hr_payroll_publication_state',
      sql`(${t.status}='published' and ${t.withdrawnAt} is null and ${t.withdrawnBy} is null and ${t.withdrawalReason} is null) or (${t.status}='withdrawn' and ${t.withdrawnAt} is not null and ${t.withdrawnBy} is not null and ${t.withdrawalReason} is not null and length(trim(${t.withdrawalReason}))>0)`
    ),
  ]
);

export const hrPayrollAcknowledgement = sqliteTable(
  'hr_payroll_acknowledgement',
  {
    id: text('id').primaryKey(),
    ...owner(),
    userId: text('user_id').notNull(),
    publicationId: text('publication_id')
      .notNull()
      .references(() => hrPayrollPublication.id),
    publicationVersion: integer('publication_version').notNull(),
    acknowledgedAt: integer('acknowledged_at').notNull(),
    requestKey: text('request_key').notNull(),
  },
  (t) => [
    uniqueIndex('hr_payroll_ack_actor').on(
      t.companyId,
      t.publicationId,
      t.userId
    ),
    check('hr_payroll_ack_version', sql`${t.publicationVersion}>0`),
  ]
);
