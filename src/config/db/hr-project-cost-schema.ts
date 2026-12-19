import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany } from './hr-core-schema';
import { hrPayroll, hrTimesheet } from './hr-operations-schema';
import {
  hrPayrollCalculation,
  hrPayrollCalculationLine,
} from './hr-payroll-settlement-schema';

const identity = () => ({
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => hrCompany.id),
  status: text('status').notNull().default('active'),
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
const named = () => ({
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameTranslationsJson: text('name_translations_json').notNull().default('{}'),
});
const state = (t: { status: any; version: any }) =>
  sql`${t.status} in ('active','archived') and ${t.version}>0`;
const label = (t: { code: any; name: any; nameTranslationsJson: any }) =>
  sql`length(${t.code}) between 1 and 64 and ${t.code} not glob '*[^A-Z0-9_-]*' and length(trim(${t.name})) between 1 and 200 and json_valid(${t.nameTranslationsJson}) and json_type(${t.nameTranslationsJson})='object'`;

/** Cost classification is independent of personnel departments and sites. */
export const hrProjectCostProject = sqliteTable(
  'hr_project_cost_project',
  { ...identity(), ...named() },
  (t) => [
    uniqueIndex('hr_project_cost_project_company_id').on(t.companyId, t.id),
    uniqueIndex('hr_project_cost_project_code').on(t.companyId, t.code),
    check('hr_project_cost_project_state', state(t)),
    check('hr_project_cost_project_label', label(t)),
  ]
);
export const hrProjectCostGroup = sqliteTable(
  'hr_project_cost_group',
  { ...identity(), ...named() },
  (t) => [
    uniqueIndex('hr_project_cost_group_company_id').on(t.companyId, t.id),
    uniqueIndex('hr_project_cost_group_code').on(t.companyId, t.code),
    check('hr_project_cost_group_state', state(t)),
    check('hr_project_cost_group_label', label(t)),
  ]
);
export const hrProjectCostProjectGroup = sqliteTable(
  'hr_project_cost_project_group',
  {
    ...identity(),
    projectId: text('project_id').notNull(),
    groupId: text('group_id').notNull(),
  },
  (t) => [
    uniqueIndex('hr_project_cost_link_company_id').on(t.companyId, t.id),
    uniqueIndex('hr_project_cost_link_project_group').on(
      t.companyId,
      t.projectId,
      t.groupId
    ),
    index('hr_project_cost_link_project').on(
      t.companyId,
      t.projectId,
      t.status,
      t.groupId
    ),
    index('hr_project_cost_link_group').on(
      t.companyId,
      t.groupId,
      t.status,
      t.projectId
    ),
    foreignKey({
      columns: [t.companyId, t.projectId],
      foreignColumns: [hrProjectCostProject.companyId, hrProjectCostProject.id],
    }),
    foreignKey({
      columns: [t.companyId, t.groupId],
      foreignColumns: [hrProjectCostGroup.companyId, hrProjectCostGroup.id],
    }),
    check('hr_project_cost_link_state', state(t)),
  ]
);
export const hrProjectCostJob = sqliteTable(
  'hr_project_cost_job',
  {
    ...identity(),
    ...named(),
    projectGroupId: text('project_group_id').notNull(),
  },
  (t) => [
    uniqueIndex('hr_project_cost_job_company_id').on(t.companyId, t.id),
    uniqueIndex('hr_project_cost_job_code').on(
      t.companyId,
      t.projectGroupId,
      t.code
    ),
    index('hr_project_cost_job_link').on(
      t.companyId,
      t.projectGroupId,
      t.status,
      t.code
    ),
    foreignKey({
      columns: [t.companyId, t.projectGroupId],
      foreignColumns: [
        hrProjectCostProjectGroup.companyId,
        hrProjectCostProjectGroup.id,
      ],
    }),
    check('hr_project_cost_job_state', state(t)),
    check('hr_project_cost_job_label', label(t)),
  ]
);

/** Explicit minute allocation against an approved, versioned timesheet. */
export const hrProjectTimeAllocation = sqliteTable(
  'hr_project_time_allocation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    timesheetId: text('timesheet_id').notNull(),
    timesheetVersion: integer('timesheet_version').notNull(),
    revision: integer('revision').notNull(),
    status: text('status').notNull().default('active'),
    sourceJson: text('source_json').notNull(),
    allocationsJson: text('allocations_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.companyId, t.timesheetId],
      foreignColumns: [hrTimesheet.companyId, hrTimesheet.id],
    }),
    uniqueIndex('hr_project_time_revision').on(
      t.companyId,
      t.timesheetId,
      t.revision
    ),
    uniqueIndex('hr_project_time_active')
      .on(t.companyId, t.timesheetId)
      .where(sql`${t.status}='active'`),
    index('hr_project_time_source').on(
      t.companyId,
      t.timesheetId,
      t.timesheetVersion
    ),
    check(
      'hr_project_time_state',
      sql`${t.status} in ('active','superseded') and ${t.revision}>0 and ${t.timesheetVersion}>0`
    ),
    check(
      'hr_project_time_json',
      sql`json_valid(${t.sourceJson}) and json_type(${t.sourceJson})='object' and json_valid(${t.allocationsJson}) and json_type(${t.allocationsJson})='array'`
    ),
  ]
);

/** HR-entered attribution of one approved fixed-salary calculation line. */
export const hrProjectSalaryAllocation = sqliteTable(
  'hr_project_salary_allocation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    payrollId: text('payroll_id')
      .notNull()
      .references(() => hrPayroll.id),
    calculationId: text('calculation_id')
      .notNull()
      .references(() => hrPayrollCalculation.id),
    lineId: text('line_id')
      .notNull()
      .references(() => hrPayrollCalculationLine.id),
    revision: integer('revision').notNull(),
    status: text('status').notNull().default('active'),
    sourceJson: text('source_json').notNull(),
    allocationsJson: text('allocations_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_project_salary_revision').on(
      t.companyId,
      t.lineId,
      t.revision
    ),
    uniqueIndex('hr_project_salary_active')
      .on(t.companyId, t.lineId)
      .where(sql`${t.status}='active'`),
    index('hr_project_salary_payroll').on(
      t.companyId,
      t.payrollId,
      t.calculationId
    ),
    check(
      'hr_project_salary_state',
      sql`${t.status} in ('active','superseded') and ${t.revision}>0`
    ),
    check(
      'hr_project_salary_json',
      sql`json_valid(${t.sourceJson}) and json_type(${t.sourceJson})='object' and json_valid(${t.allocationsJson}) and json_type(${t.allocationsJson})='array'`
    ),
  ]
);
