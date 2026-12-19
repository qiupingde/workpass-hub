import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson, hrSite } from './hr-core-schema';
import { hrTimesheet } from './hr-operations-schema';

export const hrTimeBatch = sqliteTable(
  'hr_time_batch',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    siteId: text('site_id')
      .notNull()
      .references(() => hrSite.id),
    date: text('date').notNull(),
    createdBy: text('created_by').notNull(),
    version: integer('version').notNull().default(1),
    inputRevision: integer('input_revision').notNull().default(1),
    templateJson: text('template_json').notNull().default('null'),
    selectionJson: text('selection_json').notNull(),
    selectionHash: text('selection_hash').notNull(),
    selectedCount: integer('selected_count').notNull(),
    previewCursor: integer('preview_cursor').notNull().default(0),
    status: text('status').notNull().default('active'),
    cancelReason: text('cancel_reason').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_time_batch_owner').on(t.companyId, t.createdBy, t.createdAt),
    check(
      'hr_time_batch_state',
      sql`${t.status} in ('active','cancelled') and ${t.version}>0 and ${t.inputRevision}>0 and ${t.selectedCount}>0 and ${t.selectedCount}<=1000 and ${t.previewCursor}>=0 and ${t.previewCursor}<=${t.selectedCount}`
    ),
    check(
      'hr_time_batch_json',
      sql`json_valid(${t.templateJson}) and json_valid(${t.selectionJson})`
    ),
  ]
);
export const hrTimeBatchItem = sqliteTable(
  'hr_time_batch_item',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    batchId: text('batch_id')
      .notNull()
      .references(() => hrTimeBatch.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    ordinal: integer('ordinal').notNull(),
    version: integer('version').notNull().default(1),
    plannedTimesheetId: text('planned_timesheet_id').notNull(),
    overrideJson: text('override_json').notNull().default('{}'),
    excluded: integer('excluded', { mode: 'boolean' }).notNull().default(false),
    issuesJson: text('issues_json').notNull().default('[]'),
    validationRevision: integer('validation_revision').notNull().default(0),
    targetTimesheetId: text('target_timesheet_id').references(
      () => hrTimesheet.id
    ),
    targetTimesheetVersion: integer('target_timesheet_version'),
    stage: text('stage').notNull().default('input'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_time_batch_item_person').on(
      t.companyId,
      t.batchId,
      t.personId
    ),
    uniqueIndex('hr_time_batch_item_ordinal').on(t.batchId, t.ordinal),
    uniqueIndex('hr_time_batch_planned_time').on(t.plannedTimesheetId),
    uniqueIndex('hr_time_batch_target_time').on(t.targetTimesheetId),
    check(
      'hr_time_batch_item_state',
      sql`${t.stage} in ('input','saved','submitted') and ${t.version}>0 and ${t.ordinal}>=0 and ${t.validationRevision}>=0 and (${t.targetTimesheetVersion} is null or ${t.targetTimesheetVersion}>0)`
    ),
    check(
      'hr_time_batch_item_json',
      sql`json_valid(${t.overrideJson}) and json_valid(${t.issuesJson})`
    ),
    check(
      'hr_time_batch_item_target',
      sql`${t.excluded} in (0,1) and ((${t.stage}='input' and ${t.targetTimesheetId} is null and ${t.targetTimesheetVersion} is null) or (${t.stage} in ('saved','submitted') and ${t.targetTimesheetId} is not null and ${t.targetTimesheetVersion} is not null and ${t.targetTimesheetId}=${t.plannedTimesheetId}))`
    ),
  ]
);
