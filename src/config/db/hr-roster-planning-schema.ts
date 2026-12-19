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
import { hrSchedulePlan } from './hr-roster-schema';

export const hrPlanningSkill = sqliteTable(
  'hr_planning_skill',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('active'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_planning_skill_code').on(t.companyId, t.code),
    check(
      'hr_planning_skill_state',
      sql`${t.version}>0 and ${t.status} in ('active','inactive')`
    ),
  ]
);

export const hrPlanningQualification = sqliteTable(
  'hr_planning_qualification',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    skillId: text('skill_id')
      .notNull()
      .references(() => hrPlanningSkill.id),
    startOn: text('start_on').notNull(),
    endOn: text('end_on'),
    status: text('status').notNull().default('active'),
    reason: text('reason').notNull(),
    version: integer('version').notNull().default(1),
    confirmedBy: text('confirmed_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_planning_qualification_scope').on(
      t.companyId,
      t.personId,
      t.skillId,
      t.startOn,
      t.endOn
    ),
    check(
      'hr_planning_qualification_state',
      sql`${t.version}>0 and ${t.status} in ('active','revoked') and (${t.endOn} is null or ${t.endOn}>=${t.startOn})`
    ),
  ]
);

export const hrPlanningProfile = sqliteTable(
  'hr_planning_profile',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    key: text('key').notNull(),
    revision: integer('revision').notNull(),
    version: integer('version').notNull().default(1),
    name: text('name').notNull(),
    status: text('status').notNull().default('draft'),
    definitionJson: text('definition_json').notNull(),
    createdBy: text('created_by').notNull(),
    publishedBy: text('published_by'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    publishedAt: integer('published_at'),
  },
  (t) => [
    uniqueIndex('hr_planning_profile_revision').on(
      t.companyId,
      t.key,
      t.revision
    ),
    index('hr_planning_profile_list').on(t.companyId, t.status, t.createdAt),
    check(
      'hr_planning_profile_state',
      sql`${t.version}>0 and ${t.revision}>0 and ${t.status} in ('draft','published') and json_valid(${t.definitionJson})`
    ),
  ]
);

export const hrPlanningRun = sqliteTable(
  'hr_planning_run',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    name: text('name').notNull(),
    startOn: text('start_on').notNull(),
    endOn: text('end_on').notNull(),
    profileId: text('profile_id')
      .notNull()
      .references(() => hrPlanningProfile.id),
    status: text('status').notNull().default('draft'),
    outcome: text('outcome').notNull().default('not_generated'),
    version: integer('version').notNull().default(1),
    inputRevision: integer('input_revision').notNull().default(1),
    selectionJson: text('selection_json').notNull(),
    selectionHash: text('selection_hash').notNull(),
    inputJson: text('input_json').notNull(),
    sourceJson: text('source_json').notNull().default('null'),
    resultJson: text('result_json').notNull().default('null'),
    sourceFingerprint: text('source_fingerprint'),
    manifestHash: text('manifest_hash'),
    reason: text('reason').notNull(),
    reviewReason: text('review_reason'),
    planId: text('plan_id').references(() => hrSchedulePlan.id),
    reviewedBy: text('reviewed_by'),
    publishedBy: text('published_by'),
    createdBy: text('created_by').notNull(),
    capturedAt: integer('captured_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    generatedAt: integer('generated_at'),
    reviewedAt: integer('reviewed_at'),
    publishedAt: integer('published_at'),
  },
  (t) => [
    uniqueIndex('hr_planning_run_plan').on(t.planId),
    index('hr_planning_run_list').on(t.companyId, t.status, t.createdAt),
    check(
      'hr_planning_run_state',
      sql`${t.version}>0 and ${t.inputRevision}>0 and ${t.startOn}<=${t.endOn} and julianday(${t.endOn})-julianday(${t.startOn})<31 and ${t.status} in ('draft','generated','reviewed','published','cancelled') and ${t.outcome} in ('not_generated','feasible','infeasible','search_exhausted','invalid_input') and (${t.status} not in ('reviewed','published') or (${t.outcome}='feasible' and ${t.manifestHash} is not null and ${t.reviewedBy} is not null))`
    ),
    check(
      'hr_planning_run_json',
      sql`json_valid(${t.selectionJson}) and json_valid(${t.inputJson}) and json_valid(${t.sourceJson}) and json_valid(${t.resultJson}) and json_array_length(${t.selectionJson}) between 1 and 100 and length(cast(${t.sourceJson} as blob))<=1900000 and length(cast(${t.resultJson} as blob))<=1900000`
    ),
  ]
);
