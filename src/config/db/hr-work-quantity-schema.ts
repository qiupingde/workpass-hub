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

const policyColumns = () => ({
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => hrCompany.id),
  policyKey: text('policy_key').notNull(),
  revision: integer('revision').notNull(),
  version: integer('version').notNull().default(1),
  status: text('status').notNull().default('draft'),
  effectiveFrom: text('effective_from').notNull(),
  effectiveUntil: text('effective_until'),
  deactivatedFrom: text('deactivated_from'),
  definitionJson: text('definition_json').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: integer('created_at').notNull(),
  publishedBy: text('published_by'),
  publishedAt: integer('published_at'),
  retiredAt: integer('retired_at'),
});
export const hrWorkAdjustmentPolicy = sqliteTable(
  'hr_work_adjustment_policy',
  policyColumns(),
  (t) => [
    uniqueIndex('hr_work_adjustment_revision').on(
      t.companyId,
      t.policyKey,
      t.revision
    ),
    index('hr_work_adjustment_dates').on(
      t.companyId,
      t.status,
      t.effectiveFrom
    ),
    check(
      'hr_work_adjustment_state',
      sql`${t.version}>0 and ${t.revision}>0 and ${t.status} in ('draft','published') and json_valid(${t.definitionJson})`
    ),
  ]
);
export const hrWorkAllowancePolicy = sqliteTable(
  'hr_work_allowance_policy',
  policyColumns(),
  (t) => [
    uniqueIndex('hr_work_allowance_revision').on(
      t.companyId,
      t.policyKey,
      t.revision
    ),
    index('hr_work_allowance_dates').on(t.companyId, t.status, t.effectiveFrom),
    check(
      'hr_work_allowance_state',
      sql`${t.version}>0 and ${t.revision}>0 and ${t.status} in ('draft','published') and json_valid(${t.definitionJson})`
    ),
  ]
);
export const hrWorkQuantityStatement = sqliteTable(
  'hr_work_quantity_statement',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    startOn: text('start_on').notNull(),
    endOn: text('end_on').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('draft'),
    sourceFingerprint: text('source_fingerprint').notNull(),
    sourceJson: text('source_json').notNull(),
    resultJson: text('result_json').notNull(),
    scopeJson: text('scope_json').notNull(),
    replacesId: text('replaces_id').references(
      (): AnySQLiteColumn => hrWorkQuantityStatement.id
    ),
    replacedById: text('replaced_by_id').references(
      (): AnySQLiteColumn => hrWorkQuantityStatement.id
    ),
    reason: text('reason').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    confirmedBy: text('confirmed_by'),
    confirmedAt: integer('confirmed_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_work_quantity_person_period').on(
      t.companyId,
      t.personId,
      t.startOn,
      t.endOn
    ),
    check(
      'hr_work_quantity_statement_state',
      sql`${t.version}>0 and ${t.status} in ('draft','confirmed','cancelled','superseded') and ${t.startOn}<=${t.endOn} and json_valid(${t.sourceJson}) and json_valid(${t.resultJson}) and json_valid(${t.scopeJson}) and (${t.status} not in ('confirmed','superseded') or (${t.confirmedAt} is not null and ${t.confirmedBy} is not null))`
    ),
  ]
);
export const hrWorkQuantityLine = sqliteTable(
  'hr_work_quantity_line',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    statementId: text('statement_id')
      .notNull()
      .references(() => hrWorkQuantityStatement.id),
    lineIndex: integer('line_index').notNull(),
    kind: text('kind').notNull(),
    date: text('date').notNull(),
    adjustmentPolicyId: text('adjustment_policy_id').references(
      () => hrWorkAdjustmentPolicy.id
    ),
    allowancePolicyId: text('allowance_policy_id').references(
      () => hrWorkAllowancePolicy.id
    ),
    contentJson: text('content_json').notNull(),
  },
  (t) => [
    uniqueIndex('hr_work_quantity_line_order').on(t.statementId, t.lineIndex),
    check(
      'hr_work_quantity_line_state',
      sql`${t.lineIndex}>=0 and json_valid(${t.contentJson}) and ((${t.kind}='adjustment' and ${t.adjustmentPolicyId} is not null and ${t.allowancePolicyId} is null) or (${t.kind}='allowance' and ${t.allowancePolicyId} is not null and ${t.adjustmentPolicyId} is null))`
    ),
  ]
);
export const hrWorkQuantityClaim = sqliteTable(
  'hr_work_quantity_claim',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    statementId: text('statement_id')
      .notNull()
      .references(() => hrWorkQuantityStatement.id),
    claimKey: text('claim_key').notNull(),
    active: integer('active').notNull().default(1),
    sourceJson: text('source_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_work_quantity_active_claim')
      .on(t.companyId, t.personId, t.claimKey)
      .where(sql`active = 1`),
    index('hr_work_quantity_claim_statement').on(t.statementId),
    check(
      'hr_work_quantity_claim_state',
      sql`${t.active} in (0,1) and json_valid(${t.sourceJson})`
    ),
  ]
);
