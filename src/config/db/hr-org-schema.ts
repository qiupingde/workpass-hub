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

/** Stable company-owned identities used by workflow conditions, never free-form request claims. */
export const hrOrganizationUnit = sqliteTable(
  'hr_organization_unit',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    nameTranslationsJson: text('name_translations_json'),
    nameKey: text('name_key').notNull(),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_org_unit_company_kind_name').on(
      t.companyId,
      t.kind,
      t.nameKey
    ),
    index('hr_org_unit_company_active').on(t.companyId, t.active),
    check(
      'hr_org_unit_kind',
      sql`${t.kind} in ('department', 'position', 'group')`
    ),
    check('hr_org_unit_version', sql`${t.version} > 0`),
  ]
);

/** Existing hr_person.occupation/details_json stay untouched; this is the explicit authority. */
export const hrPersonOrganization = sqliteTable(
  'hr_person_organization',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    departmentId: text('department_id'),
    positionId: text('position_id'),
    groupIdsJson: text('group_ids_json').notNull().default('[]'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_person_org_company_person').on(t.companyId, t.personId),
    check('hr_person_org_version', sql`${t.version} > 0`),
    check(
      'hr_person_org_groups_json',
      sql`json_valid(${t.groupIdsJson}) and json_type(${t.groupIdsJson}) = 'array'`
    ),
  ]
);
