import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson } from './hr-core-schema';
import { hrLeaveEntitlementLot } from './hr-leave-entitlement-schema';

export const hrHolidayOccurrence = sqliteTable(
  'hr_holiday_occurrence',
  {
    id: text('id').primaryKey().notNull(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    originalOn: text('original_on').notNull(),
    legacyAnchorOn: text('legacy_anchor_on').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull(),
    firstCalendarVersion: integer('first_calendar_version').notNull(),
    lastCalendarVersion: integer('last_calendar_version').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_holiday_occurrence_origin').on(t.companyId, t.originalOn),
    check(
      'hr_holiday_occurrence_date',
      sql`${t.originalOn} between '2000-01-01' and '2199-12-31' and date(${t.originalOn},'+0 days') is ${t.originalOn}`
    ),
    check(
      'hr_holiday_occurrence_state',
      sql`${t.version}>0 and ${t.status} in ('active','retired') and ${t.firstCalendarVersion}>=0 and ${t.lastCalendarVersion}>=${t.firstCalendarVersion} and length(${t.originalOn})=10 and ${t.originalOn}=${t.legacyAnchorOn}`
    ),
  ]
);

export const hrPersonalHolidayObservance = sqliteTable(
  'hr_personal_holiday_observance',
  {
    id: text('id').primaryKey().notNull(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    occurrenceId: text('occurrence_id')
      .notNull()
      .references(() => hrHolidayOccurrence.id),
    originalOn: text('original_on').notNull(),
    observedOn: text('observed_on').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('draft'),
    replacesId: text('replaces_id').references(
      (): AnySQLiteColumn => hrPersonalHolidayObservance.id
    ),
    replacesVersion: integer('replaces_version'),
    replacedById: text('replaced_by_id').references(
      (): AnySQLiteColumn => hrPersonalHolidayObservance.id
    ),
    occurrenceVersion: integer('occurrence_version').notNull(),
    calendarVersion: integer('calendar_version').notNull(),
    componentKey: text('component_key'),
    componentRuleSnapshotJson: text('component_rule_snapshot_json')
      .notNull()
      .default('{}'),
    applicabilityBasis: text('applicability_basis').notNull().default(''),
    managementReason: text('management_reason').notNull().default(''),
    employeeNote: text('employee_note').notNull().default(''),
    confirmedBy: text('confirmed_by'),
    confirmedAt: integer('confirmed_at'),
    cancelledBy: text('cancelled_by'),
    cancelledAt: integer('cancelled_at'),
    cancellationReason: text('cancellation_reason'),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_personal_holiday_current_origin')
      .on(t.companyId, t.personId, t.occurrenceId)
      .where(sql`status='confirmed'`),
    uniqueIndex('hr_personal_holiday_current_date')
      .on(t.companyId, t.personId, t.observedOn)
      .where(sql`status='confirmed'`),
    index('hr_personal_holiday_history').on(
      t.companyId,
      t.personId,
      t.observedOn,
      t.createdAt,
      t.id
    ),
    check(
      'hr_personal_holiday_dates',
      sql`${t.originalOn} between '2000-01-01' and '2199-12-31' and ${t.observedOn} between '2000-01-01' and '2199-12-31' and date(${t.originalOn},'+0 days') is ${t.originalOn} and date(${t.observedOn},'+0 days') is ${t.observedOn} and ((${t.replacesId} is null and ${t.replacesVersion} is null) or (${t.replacesId} is not null and ${t.replacesVersion} is not null and ${t.replacesVersion}>0))`
    ),
    check(
      'hr_personal_holiday_state',
      sql`${t.version}>0 and ${t.occurrenceVersion}>0 and ${t.calendarVersion}>=0 and ${t.status} in ('draft','confirmed','superseded','cancelled') and length(${t.originalOn})=10 and length(${t.observedOn})=10 and ${t.originalOn}<>${t.observedOn} and (${t.replacesId} is null or ${t.replacesId}<>${t.id}) and (${t.replacedById} is null or ${t.replacedById}<>${t.id}) and json_valid(${t.componentRuleSnapshotJson}) and ((${t.confirmedAt} is null and ${t.confirmedBy} is null and ${t.status} in ('draft','cancelled')) or (${t.confirmedAt} is not null and ${t.confirmedBy} is not null and ${t.status} in ('confirmed','superseded','cancelled') and length(trim(${t.applicabilityBasis}))>0 and length(trim(${t.managementReason}))>0)) and ((${t.status}='cancelled' and ${t.cancelledAt} is not null and ${t.cancelledBy} is not null and ${t.cancellationReason} is not null and length(trim(${t.cancellationReason}))>0) or (${t.status}<>'cancelled' and ${t.cancelledAt} is null and ${t.cancelledBy} is null and ${t.cancellationReason} is null)) and ((${t.status}='superseded' and ${t.replacedById} is not null) or (${t.status}<>'superseded' and ${t.replacedById} is null))`
    ),
  ]
);

export const hrPersonalCalendarDayRevision = sqliteTable(
  'hr_personal_calendar_day_revision',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    date: text('date').notNull(),
    version: integer('version').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.personId, t.date] }),
    check(
      'hr_personal_calendar_day_date',
      sql`${t.date} between '2000-01-01' and '2199-12-31' and date(${t.date},'+0 days') is ${t.date}`
    ),
    check(
      'hr_personal_calendar_day_version',
      sql`${t.version}>0 and length(${t.date})=10`
    ),
  ]
);

export const hrHolidayComponentElection = sqliteTable(
  'hr_holiday_component_election',
  {
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    occurrenceId: text('occurrence_id')
      .notNull()
      .references(() => hrHolidayOccurrence.id),
    componentKey: text('component_key').notNull(),
    version: integer('version').notNull(),
    kind: text('kind').notNull(),
    lotId: text('lot_id').references(() => hrLeaveEntitlementLot.id),
    observanceId: text('observance_id').references(
      () => hrPersonalHolidayObservance.id
    ),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.companyId, t.personId, t.occurrenceId, t.componentKey],
    }),
    check(
      'hr_holiday_component_kind',
      sql`${t.version}>0 and length(trim(${t.componentKey}))>0 and ((${t.kind}='lot' and ${t.lotId} is not null and ${t.observanceId} is null) or (${t.kind}='observance' and ${t.observanceId} is not null and ${t.lotId} is null))`
    ),
  ]
);
