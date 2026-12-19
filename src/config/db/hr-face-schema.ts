import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany, hrPerson, hrSite } from './hr-core-schema';

export const hrFaceProfile = sqliteTable(
  'hr_face_profile',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    userId: text('user_id').notNull(),
    status: text('status').notNull().default('pending'),
    templateCipher: text('template_cipher').notNull(),
    reviewImageCipher: text('review_image_cipher'),
    modelVersion: text('model_version').notNull(),
    consentVersion: text('consent_version').notNull(),
    enrolledAt: integer('enrolled_at').notNull(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewReason: text('review_reason').notNull().default(''),
    version: integer('version').notNull().default(1),
    // Operator who captured the reference (the employee for self-service, or
    // the face.manage user for admin enrollment). userId is the subject's
    // linked account at enrollment time ('' when the worker has no login yet).
    enrolledBy: text('enrolled_by'),
    enrollmentMethod: text('enrollment_method').notNull().default('self'),
    consentJson: text('consent_json').notNull().default('{}'),
    supersedesId: text('supersedes_id'),
    previousMatch: text('previous_match'),
    endedBy: text('ended_by'),
    endedAt: integer('ended_at'),
    endReason: text('end_reason').notNull().default(''),
  },
  (t) => [
    // Versioned references: one current reference per person, history kept.
    uniqueIndex('hr_face_company_person_current')
      .on(t.companyId, t.personId)
      .where(sql`status in ('pending', 'active')`),
    index('hr_face_profile_person_history').on(
      t.companyId,
      t.personId,
      t.enrolledAt
    ),
  ]
);

export const hrFaceSession = sqliteTable(
  'hr_face_session',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    userId: text('user_id').notNull(),
    purpose: text('purpose').notNull(),
    siteId: text('site_id').references(() => hrSite.id),
    profileVersion: integer('profile_version'),
    attendanceEvidenceRequired: integer('attendance_evidence_required', {
      mode: 'boolean',
    })
      .notNull()
      .default(false),
    status: text('status').notNull().default('pending'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    resultJson: text('result_json'),
    mode: text('mode').notNull().default('self'),
  },
  (t) => [
    index('hr_face_session_owner').on(t.companyId, t.userId, t.createdAt),
    check(
      'hr_face_session_attendance_evidence',
      sql`${t.attendanceEvidenceRequired} in (0,1)`
    ),
  ]
);

export const hrClockSession = sqliteTable(
  'hr_clock_session',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    userId: text('user_id').notNull(),
    siteId: text('site_id')
      .notNull()
      .references(() => hrSite.id),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    status: text('status').notNull().default('open'),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    uniqueIndex('hr_one_open_clock')
      .on(t.companyId, t.personId)
      .where(sql`ended_at is null`),
    index('hr_clock_company_start').on(t.companyId, t.startedAt),
  ]
);

export const hrFacePunch = sqliteTable(
  'hr_face_punch',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    userId: text('user_id').notNull(),
    siteId: text('site_id')
      .notNull()
      .references(() => hrSite.id),
    clockSessionId: text('clock_session_id')
      .notNull()
      .references(() => hrClockSession.id),
    verificationSessionId: text('verification_session_id')
      .notNull()
      .references(() => hrFaceSession.id),
    action: text('action').notNull(),
    occurredAt: integer('occurred_at').notNull(),
    score: real('score').notNull(),
    livenessStatus: text('liveness_status').notNull(),
    modelVersion: text('model_version').notNull(),
  },
  (t) => [
    uniqueIndex('hr_face_punch_verification').on(t.verificationSessionId),
    index('hr_face_punch_person_time').on(
      t.companyId,
      t.personId,
      t.occurredAt
    ),
  ]
);

/** Every capture attempt (accepted or not). Holds no image or template: only
 * a keyed hash of the submitted bytes for replay detection. */
export const hrFaceAttempt = sqliteTable(
  'hr_face_attempt',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    userId: text('user_id').notNull(),
    sessionId: text('session_id'),
    purpose: text('purpose').notNull(),
    siteId: text('site_id'),
    outcome: text('outcome').notNull(),
    livenessStatus: text('liveness_status'),
    score: real('score'),
    imageHash: text('image_hash'),
    canonicalImageHash: text('canonical_image_hash'),
    reviewStatus: text('review_status').notNull().default('none'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: integer('reviewed_at'),
    reviewNote: text('review_note').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    index('hr_face_attempt_review').on(
      t.companyId,
      t.reviewStatus,
      t.createdAt
    ),
    index('hr_face_attempt_person_time').on(
      t.companyId,
      t.personId,
      t.createdAt
    ),
    index('hr_face_attempt_image').on(t.companyId, t.imageHash),
    index('hr_face_attempt_canonical_image').on(
      t.companyId,
      t.canonicalImageHash
    ),
  ]
);
