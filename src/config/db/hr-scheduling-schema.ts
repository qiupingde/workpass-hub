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
import { hrSchedulePlanItem } from './hr-roster-schema';

export const hrScheduleShift = sqliteTable(
  'hr_schedule_shift',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    key: text('key').notNull(),
    code: text('code').notNull(),
    revision: integer('revision').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('draft'),
    isCurrent: integer('is_current', { mode: 'boolean' })
      .notNull()
      .default(false),
    definitionJson: text('definition_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_schedule_shift_revision').on(
      t.companyId,
      t.key,
      t.revision
    ),
    uniqueIndex('hr_schedule_shift_current')
      .on(t.companyId, t.code)
      .where(sql`is_current = 1`),
    index('hr_schedule_shift_code').on(t.companyId, t.code),
    check(
      'hr_schedule_shift_status',
      sql`${t.status} in ('draft','published')`
    ),
    check(
      'hr_schedule_shift_versions',
      sql`${t.revision}>0 and ${t.version}>0`
    ),
    check('hr_schedule_shift_definition', sql`json_valid(${t.definitionJson})`),
  ]
);
export const hrScheduleAssignment = sqliteTable(
  'hr_schedule_assignment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    shiftId: text('shift_id')
      .notNull()
      .references(() => hrScheduleShift.id),
    startOn: text('start_on').notNull(),
    endOn: text('end_on').notNull(),
    status: text('status').notNull().default('active'),
    version: integer('version').notNull().default(1),
    replacesId: text('replaces_id'),
    originPlanItemId: text('origin_plan_item_id').references(
      (): AnySQLiteColumn => hrSchedulePlanItem.id
    ),
    reason: text('reason').notNull().default(''),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_schedule_assignment_person_dates').on(
      t.companyId,
      t.personId,
      t.startOn,
      t.endOn
    ),
    uniqueIndex('hr_schedule_assignment_replacement').on(
      t.companyId,
      t.replacesId
    ),
    uniqueIndex('hr_schedule_assignment_origin').on(t.originPlanItemId),
    check('hr_schedule_assignment_range', sql`${t.startOn}<=${t.endOn}`),
    check(
      'hr_schedule_assignment_status',
      sql`${t.status} in ('active','replaced','cancelled')`
    ),
    check('hr_schedule_assignment_version', sql`${t.version}>0`),
  ]
);
export const hrScheduleSnapshot = sqliteTable(
  'hr_schedule_snapshot',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    lastDate: text('last_date').notNull(),
    assignmentId: text('assignment_id')
      .notNull()
      .references(() => hrScheduleAssignment.id),
    shiftId: text('shift_id')
      .notNull()
      .references(() => hrScheduleShift.id),
    fingerprint: text('fingerprint').notNull(),
    previewJson: text('preview_json').notNull(),
    status: text('status').notNull().default('preview'),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('hr_schedule_snapshot_person_date').on(
      t.companyId,
      t.personId,
      t.businessDate,
      t.createdAt
    ),
    check(
      'hr_schedule_snapshot_preview',
      sql`${t.status}='preview' and json_valid(${t.previewJson})`
    ),
  ]
);
