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

export const hrWorkLimitPolicy = sqliteTable(
  'hr_work_limit_policy',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    revision: integer('revision').notNull(),
    version: integer('version').notNull().default(1),
    name: text('name').notNull(),
    status: text('status').notNull().default('draft'),
    isCurrent: integer('is_current').notNull().default(0),
    definitionJson: text('definition_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    publishedBy: text('published_by'),
    publishedAt: integer('published_at'),
  },
  (t) => [
    uniqueIndex('hr_work_limit_policy_revision').on(t.companyId, t.revision),
    uniqueIndex('hr_work_limit_policy_current')
      .on(t.companyId)
      .where(sql`is_current = 1`),
    check(
      'hr_work_limit_policy_state',
      sql`${t.revision}>0 and ${t.version}>0 and ${t.status} in ('draft','published') and ${t.isCurrent} in (0,1) and (${t.isCurrent}=0 or ${t.status}='published')`
    ),
  ]
);

export const hrWorkLimitEvaluation = sqliteTable(
  'hr_work_limit_evaluation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    operationJson: text('operation_json').notNull(),
    inputFingerprint: text('input_fingerprint').notNull(),
    targetsJson: text('targets_json').notNull(),
    policyId: text('policy_id').references(() => hrWorkLimitPolicy.id),
    resultJson: text('result_json').notNull(),
    sourceJson: text('source_json').notNull(),
    sourceFingerprint: text('source_fingerprint').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('hr_work_limit_evaluation_actor').on(
      t.companyId,
      t.actorId,
      t.createdAt
    ),
  ]
);

export const hrWorkLimitException = sqliteTable(
  'hr_work_limit_exception',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    evaluationId: text('evaluation_id')
      .notNull()
      .references(() => hrWorkLimitEvaluation.id),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('pending'),
    requestedBy: text('requested_by').notNull(),
    reason: text('reason').notNull(),
    reviewReason: text('review_reason'),
    reviewedBy: text('reviewed_by'),
    createdAt: integer('created_at').notNull(),
    reviewedAt: integer('reviewed_at'),
    consumedAt: integer('consumed_at'),
    consumedRequestKey: text('consumed_request_key'),
  },
  (t) => [
    uniqueIndex('hr_work_limit_exception_evaluation').on(t.evaluationId),
    index('hr_work_limit_exception_status').on(
      t.companyId,
      t.status,
      t.createdAt
    ),
    check(
      'hr_work_limit_exception_state',
      sql`${t.version}>0 and ${t.status} in ('pending','approved','rejected','cancelled','consumed') and (${t.status}<>'consumed' or (${t.consumedAt} is not null and ${t.consumedRequestKey} is not null))`
    ),
  ]
);

/** A change token only. Canonical totals always come from hr_timesheet. */
export const hrWorkLimitDayRevision = sqliteTable(
  'hr_work_limit_day_revision',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    date: text('date').notNull(),
    revision: integer('revision').notNull().default(1),
  },
  (t) => [
    uniqueIndex('hr_work_limit_day_identity').on(
      t.companyId,
      t.personId,
      t.date
    ),
    check('hr_work_limit_day_revision_positive', sql`${t.revision}>0`),
  ]
);
