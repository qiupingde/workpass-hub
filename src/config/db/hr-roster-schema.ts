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
import { hrScheduleAssignment } from './hr-scheduling-schema';

export const hrScheduleTeam = sqliteTable(
  'hr_schedule_team',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameTranslationsJson: text('name_translations_json'),
    status: text('status').notNull().default('active'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_schedule_team_code').on(t.companyId, t.code),
    check(
      'hr_schedule_team_state',
      sql`${t.version}>0 and ${t.status} in ('active','inactive')`
    ),
  ]
);
export const hrScheduleTeamMember = sqliteTable(
  'hr_schedule_team_member',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    teamId: text('team_id')
      .notNull()
      .references(() => hrScheduleTeam.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    startOn: text('start_on').notNull(),
    endOn: text('end_on'),
    status: text('status').notNull().default('active'),
    version: integer('version').notNull().default(1),
    reason: text('reason').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_schedule_member_range').on(
      t.companyId,
      t.teamId,
      t.personId,
      t.startOn,
      t.endOn
    ),
    check(
      'hr_schedule_member_state',
      sql`${t.version}>0 and ${t.status} in ('active','cancelled') and (${t.endOn} is null or ${t.endOn}>=${t.startOn})`
    ),
  ]
);
export const hrSchedulePlan = sqliteTable(
  'hr_schedule_plan',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    key: text('key').notNull(),
    revision: integer('revision').notNull().default(1),
    version: integer('version').notNull().default(1),
    inputRevision: integer('input_revision').notNull().default(1),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('draft'),
    name: text('name').notNull(),
    sourceKind: text('source_kind').notNull(),
    sourceId: text('source_id'),
    sourceLabel: text('source_label').notNull(),
    sourceLabelTranslationsJson: text('source_label_translations_json'),
    sourcePlanId: text('source_plan_id'),
    originPlanningRunId: text('origin_planning_run_id'),
    startOn: text('start_on').notNull(),
    endOn: text('end_on').notNull(),
    captureJson: text('capture_json').notNull(),
    selectionHash: text('selection_hash').notNull(),
    capturedAt: integer('captured_at').notNull(),
    templateJson: text('template_json').notNull().default('null'),
    exclusionsJson: text('exclusions_json').notNull(),
    copyJson: text('copy_json').notNull().default('null'),
    reason: text('reason').notNull(),
    itemCount: integer('item_count').notNull(),
    previewCursor: integer('preview_cursor').notNull().default(0),
    manifestHash: text('manifest_hash'),
    publishedAt: integer('published_at'),
    publishedBy: text('published_by'),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_schedule_plan_revision').on(t.companyId, t.key, t.revision),
    index('hr_schedule_plan_list').on(t.companyId, t.status, t.createdAt),
    check(
      'hr_schedule_plan_state',
      sql`${t.status} in ('draft','published','cancelled') and ${t.kind} in ('apply','copy','withdraw') and ${t.sourceKind} in ('day_override','person','team','site') and ${t.version}>0 and ${t.inputRevision}>0 and ${t.revision}>0 and ${t.startOn}<=${t.endOn} and ${t.itemCount}>0 and ${t.itemCount}<=5000 and ${t.previewCursor}>=0 and ${t.previewCursor}<=${t.itemCount}`
    ),
    check(
      'hr_schedule_plan_json',
      sql`json_valid(${t.captureJson}) and json_valid(${t.templateJson}) and json_valid(${t.exclusionsJson}) and json_valid(${t.copyJson})`
    ),
  ]
);
export const hrSchedulePlanItem = sqliteTable(
  'hr_schedule_plan_item',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    planId: text('plan_id')
      .notNull()
      .references(() => hrSchedulePlan.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    plannedSiteId: text('planned_site_id').references(() => hrSite.id),
    planningProvenanceJson: text('planning_provenance_json'),
    ordinal: integer('ordinal').notNull(),
    version: integer('version').notNull().default(1),
    targetJson: text('target_json').notNull().default('null'),
    overrideJson: text('override_json').notNull().default('null'),
    eligibilityJson: text('eligibility_json').notNull(),
    replacementsJson: text('replacements_json').notNull().default('[]'),
    excluded: integer('excluded', { mode: 'boolean' }).notNull().default(false),
    exclusionReason: text('exclusion_reason'),
    isDayOverride: integer('is_day_override', { mode: 'boolean' })
      .notNull()
      .default(false),
    reason: text('reason').notNull().default(''),
    lifecycle: text('lifecycle').notNull().default('staged'),
    plannedAssignmentId: text('planned_assignment_id').notNull(),
    assignmentId: text('assignment_id').references(
      (): AnySQLiteColumn => hrScheduleAssignment.id
    ),
    replacedByItemId: text('replaced_by_item_id'),
    previewJson: text('preview_json').notNull().default('null'),
    validationRevision: integer('validation_revision').notNull().default(0),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_schedule_item_day').on(
      t.planId,
      t.personId,
      t.businessDate
    ),
    uniqueIndex('hr_schedule_item_ordinal').on(t.planId, t.ordinal),
    uniqueIndex('hr_schedule_item_assignment').on(t.assignmentId),
    uniqueIndex('hr_schedule_item_planned_assignment').on(
      t.plannedAssignmentId
    ),
    index('hr_schedule_item_candidates').on(
      t.companyId,
      t.personId,
      t.businessDate,
      t.lifecycle
    ),
    check(
      'hr_schedule_item_state',
      sql`${t.version}>0 and ${t.ordinal}>=0 and ${t.validationRevision}>=0 and ${t.excluded} in (0,1) and ${t.isDayOverride} in (0,1) and ${t.lifecycle} in ('staged','active','replaced','withdrawn') and (${t.assignmentId} is null or ${t.assignmentId}=${t.plannedAssignmentId}) and (${t.lifecycle}<>'staged' or ${t.assignmentId} is null)`
    ),
    check(
      'hr_schedule_item_json',
      sql`json_valid(${t.targetJson}) and json_valid(${t.overrideJson}) and json_valid(${t.eligibilityJson}) and json_valid(${t.replacementsJson}) and json_valid(${t.previewJson})`
    ),
  ]
);
export const hrScheduleDayControl = sqliteTable(
  'hr_schedule_day_control',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    version: integer('version').notNull().default(1),
    locked: integer('locked', { mode: 'boolean' }).notNull().default(false),
    reason: text('reason').notNull().default(''),
    updatedBy: text('updated_by').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_schedule_control_day').on(
      t.companyId,
      t.personId,
      t.businessDate
    ),
    check(
      'hr_schedule_control_state',
      sql`${t.version}>0 and ${t.locked} in (0,1)`
    ),
  ]
);
