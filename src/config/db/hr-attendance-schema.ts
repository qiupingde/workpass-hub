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
import { hrClockSession } from './hr-face-schema';

const meta = () => ({
  version: integer('version').notNull().default(1),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** New companies and companies without a saved policy default to review. */
export const hrAttendanceFacePolicy = sqliteTable(
  'hr_attendance_face_policy',
  {
    companyId: text('company_id')
      .primaryKey()
      .references(() => hrCompany.id),
    mode: text('mode').notNull(),
    updatedBy: text('updated_by').notNull(),
    ...meta(),
  },
  (t) => [
    check(
      'hr_attendance_face_policy_valid',
      sql`${t.mode} in ('automatic','review') and ${t.version}>0`
    ),
  ]
);

/** Absence inherits all active company sites. A selected empty array denies all. */
export const hrAttendanceSiteAccess = sqliteTable(
  'hr_attendance_site_access',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    mode: text('mode').notNull(),
    siteIdsJson: text('site_ids_json').notNull(),
    updatedBy: text('updated_by').notNull(),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_attendance_site_access_person').on(t.companyId, t.personId),
    check(
      'hr_attendance_site_access_valid',
      sql`${t.mode} in ('company_all','selected') and json_valid(${t.siteIdsJson}) and json_type(${t.siteIdsJson})='array' and (${t.mode}<>'company_all' or json_array_length(${t.siteIdsJson})=0) and ${t.version}>0`
    ),
  ]
);

export const hrAttendanceFence = sqliteTable(
  'hr_attendance_fence',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    siteId: text('site_id')
      .notNull()
      .references(() => hrSite.id),
    key: text('key').notNull(),
    revision: integer('revision').notNull(),
    status: text('status').notNull().default('draft'),
    isCurrent: integer('is_current', { mode: 'boolean' })
      .notNull()
      .default(false),
    definitionJson: text('definition_json').notNull(),
    createdBy: text('created_by').notNull(),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_attendance_fence_revision').on(
      t.companyId,
      t.key,
      t.revision
    ),
    uniqueIndex('hr_attendance_fence_current')
      .on(t.companyId, t.siteId)
      .where(sql`is_current = 1`),
    check(
      'hr_attendance_fence_definition',
      sql`json_valid(${t.definitionJson}) and ${t.status} in ('draft','published') and ${t.revision}>0 and ${t.version}>0`
    ),
  ]
);

/** Per-person source collection CAS; never stores a competing open-session state. */
export const hrAttendanceStream = sqliteTable(
  'hr_attendance_stream',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_attendance_stream_person').on(t.companyId, t.personId),
  ]
);

/** Immutable evidence, including explicitly labelled approved manual statements. */
export const hrAttendanceEvent = sqliteTable(
  'hr_attendance_event',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    actorId: text('actor_id').notNull(),
    installationId: text('installation_id').notNull(),
    clientEventId: text('client_event_id').notNull(),
    clientSessionId: text('client_session_id').notNull(),
    serverClockId: text('server_clock_id'),
    expectedPersonId: text('expected_person_id').notNull(),
    kind: text('kind').notNull(),
    siteId: text('site_id')
      .notNull()
      .references(() => hrSite.id),
    source: text('source').notNull(),
    deviceCapturedAt: integer('device_captured_at'),
    receivedAt: integer('received_at').notNull(),
    businessDate: text('business_date').notNull(),
    timezone: text('timezone').notNull(),
    deviceJson: text('device_json').notNull(),
    locationJson: text('location_json').notNull(),
    evidenceJson: text('evidence_json').notNull().default('{}'),
    payloadHash: text('payload_hash').notNull(),
    faceSessionId: text('face_session_id'),
    legacyFacePunchId: text('legacy_face_punch_id'),
    correctionId: text('correction_id'),
  },
  (t) => [
    uniqueIndex('hr_attendance_event_client').on(
      t.companyId,
      t.actorId,
      t.installationId,
      t.clientEventId
    ),
    uniqueIndex('hr_attendance_event_face').on(t.faceSessionId),
    uniqueIndex('hr_attendance_event_legacy').on(t.legacyFacePunchId),
    index('hr_attendance_event_person_day').on(
      t.companyId,
      t.personId,
      t.businessDate,
      t.receivedAt
    ),
    index('hr_attendance_event_session').on(
      t.companyId,
      t.personId,
      t.clientSessionId
    ),
    check(
      'hr_attendance_event_json',
      sql`json_valid(${t.deviceJson}) and json_valid(${t.locationJson}) and json_valid(${t.evidenceJson})`
    ),
    check(
      'hr_attendance_event_kind',
      sql`${t.kind} in ('clock_in','clock_out','break_start','break_end')`
    ),
  ]
);

export const hrAttendanceEventOutcome = sqliteTable(
  'hr_attendance_event_outcome',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => hrAttendanceEvent.id),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    disposition: text('disposition').notNull(),
    effectiveAt: integer('effective_at'),
    effectiveKind: text('effective_kind').notNull(),
    effectiveSiteId: text('effective_site_id')
      .notNull()
      .references(() => hrSite.id),
    timeAuthority: text('time_authority').notNull(),
    excluded: integer('excluded', { mode: 'boolean' }).notNull().default(false),
    clockSessionId: text('clock_session_id').references(
      () => hrClockSession.id
    ),
    correctionId: text('correction_id'),
    locationResultJson: text('location_result_json').notNull(),
    reasonCodesJson: text('reason_codes_json').notNull().default('[]'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_attendance_outcome_event').on(t.eventId),
    index('hr_attendance_outcome_person').on(
      t.companyId,
      t.personId,
      t.disposition
    ),
    check(
      'hr_attendance_outcome_state',
      sql`${t.disposition} in ('accepted','review_required','rejected') and json_valid(${t.locationResultJson}) and json_valid(${t.reasonCodesJson}) and ${t.version}>0`
    ),
  ]
);

export const hrAttendanceDay = sqliteTable(
  'hr_attendance_day',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    timezone: text('timezone').notNull(),
    status: text('status').notNull().default('active'),
    reason: text('reason').notNull().default(''),
    createdBy: text('created_by').notNull(),
    resolutionCorrectionId: text('resolution_correction_id'),
    ...meta(),
  },
  (t) => [
    uniqueIndex('hr_attendance_day_person').on(
      t.companyId,
      t.personId,
      t.businessDate
    ),
    check(
      'hr_attendance_day_state',
      sql`${t.status} in ('active','placeholder','withdrawn','confirmed_not_worked') and ${t.version}>0`
    ),
  ]
);

export const hrAttendanceCorrection = sqliteTable(
  'hr_attendance_correction',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    timezone: text('timezone').notNull(),
    requestedBy: text('requested_by').notNull(),
    status: text('status').notNull().default('pending'),
    sourceFingerprint: text('source_fingerprint').notNull(),
    streamVersion: integer('stream_version').notNull(),
    beforeJson: text('before_json').notNull(),
    operationsJson: text('operations_json').notNull(),
    scopeJson: text('scope_json').notNull(),
    reason: text('reason').notNull(),
    supersedesId: text('supersedes_id'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewReason: text('review_reason').notNull().default(''),
    ...meta(),
  },
  (t) => [
    index('hr_attendance_correction_queue').on(
      t.companyId,
      t.status,
      t.createdAt
    ),
    index('hr_attendance_correction_person').on(
      t.companyId,
      t.personId,
      t.businessDate
    ),
    check(
      'hr_attendance_correction_state',
      sql`${t.status} in ('pending','approved','rejected','cancelled') and ${t.version}>0 and json_valid(${t.beforeJson}) and json_valid(${t.operationsJson}) and json_valid(${t.scopeJson})`
    ),
  ]
);

export const hrAttendanceCalculation = sqliteTable(
  'hr_attendance_calculation',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    timezone: text('timezone').notNull(),
    streamVersion: integer('stream_version').notNull(),
    fingerprint: text('fingerprint').notNull(),
    resultJson: text('result_json').notNull(),
    sourceJson: text('source_json').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('hr_attendance_calculation_person').on(
      t.companyId,
      t.personId,
      t.businessDate,
      t.createdAt
    ),
    check(
      'hr_attendance_calculation_json',
      sql`json_valid(${t.resultJson}) and json_valid(${t.sourceJson})`
    ),
  ]
);

export const hrAttendanceTimesheetLink = sqliteTable(
  'hr_attendance_timesheet_link',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    calculationId: text('calculation_id').references(
      () => hrAttendanceCalculation.id
    ),
    clockSessionId: text('clock_session_id').references(
      () => hrClockSession.id
    ),
    sourceKey: text('source_key').notNull(),
    timesheetId: text('timesheet_id').notNull(),
    timesheetVersion: integer('timesheet_version').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_attendance_timesheet_source').on(t.companyId, t.sourceKey),
    uniqueIndex('hr_attendance_timesheet_target').on(t.timesheetId),
  ]
);

/** Private evidence metadata. Object bytes use the existing HR_FILES/local private-file adapter. */
export const hrAttendanceAttachment = sqliteTable(
  'hr_attendance_attachment',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    businessDate: text('business_date').notNull(),
    uploadedBy: text('uploaded_by').notNull(),
    clientUploadId: text('client_upload_id').notNull(),
    purpose: text('purpose').notNull(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    eventId: text('event_id'),
    correctionId: text('correction_id'),
    version: integer('version').notNull().default(1),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('hr_attendance_attachment_owner').on(
      t.companyId,
      t.uploadedBy,
      t.createdAt
    ),
    uniqueIndex('hr_attendance_attachment_upload').on(
      t.companyId,
      t.uploadedBy,
      t.clientUploadId
    ),
    check(
      'hr_attendance_attachment_purpose',
      sql`${t.purpose} in ('event_photo','correction')`
    ),
    check(
      'hr_attendance_attachment_size',
      sql`${t.size}>0 and ${t.size}<=3145728`
    ),
    check(
      'hr_attendance_attachment_parent',
      sql`not (${t.eventId} is not null and ${t.correctionId} is not null)`
    ),
  ]
);
