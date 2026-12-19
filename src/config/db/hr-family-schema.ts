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

import { hrCompany, hrPerson } from './hr-core-schema';

/** Family data is optional per tenant and unavailable until explicitly enabled. */
export const hrFamilyPolicy = sqliteTable(
  'hr_family_policy',
  {
    companyId: text('company_id')
      .primaryKey()
      .notNull()
      .references(() => hrCompany.id),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    check(
      'hr_family_policy_state',
      sql`${t.enabled} in (0,1) and ${t.version}>0`
    ),
  ]
);

/** Encrypted self-service correction. No request content is stored in audit text. */
export const hrFamilyCorrection = sqliteTable(
  'hr_family_correction',
  {
    id: text('id').primaryKey().notNull(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    memberId: text('member_id').notNull(),
    memberVersion: integer('member_version').notNull(),
    beforeCipher: text('before_cipher').notNull(),
    proposalCipher: text('proposal_cipher').notNull(),
    applicantId: text('applicant_id').notNull(),
    status: text('status').notNull().default('pending'),
    version: integer('version').notNull().default(1),
    reviewerId: text('reviewer_id'),
    reviewCipher: text('review_cipher'),
    createdAt: integer('created_at').notNull(),
    decidedAt: integer('decided_at'),
  },
  (t) => [
    foreignKey({
      columns: [t.companyId, t.personId, t.memberId],
      foreignColumns: [
        hrFamilyMember.companyId,
        hrFamilyMember.personId,
        hrFamilyMember.id,
      ],
      name: 'hr_family_correction_member_fk',
    }),
    uniqueIndex('hr_family_correction_pending')
      .on(t.companyId, t.memberId)
      .where(sql`${t.status}='pending'`),
    index('hr_family_correction_queue').on(
      t.companyId,
      t.status,
      t.createdAt,
      t.id
    ),
    index('hr_family_correction_owner').on(
      t.companyId,
      t.personId,
      t.createdAt,
      t.id
    ),
    check(
      'hr_family_correction_encrypted',
      sql`substr(${t.beforeCipher},1,7)='enc:v1:' and length(${t.beforeCipher})>7 and substr(${t.proposalCipher},1,7)='enc:v1:' and length(${t.proposalCipher})>7 and (${t.reviewCipher} is null or (substr(${t.reviewCipher},1,7)='enc:v1:' and length(${t.reviewCipher})>7))`
    ),
    check(
      'hr_family_correction_state',
      sql`${t.memberVersion}>0 and ${t.version}>0 and ((${t.status}='pending' and ${t.reviewerId} is null and ${t.reviewCipher} is null and ${t.decidedAt} is null) or (${t.status} in ('approved','rejected') and ${t.reviewerId} is not null and ${t.reviewerId}<>${t.applicantId} and ${t.reviewCipher} is not null and ${t.decidedAt} is not null) or (${t.status}='cancelled' and ${t.reviewerId} is not null and ${t.reviewerId}=${t.applicantId} and ${t.reviewCipher} is not null and ${t.decidedAt} is not null))`
    ),
  ]
);

/** Names and dates are encrypted together; the envelope binds company/person/id. */
export const hrFamilyMember = sqliteTable(
  'hr_family_member',
  {
    id: text('id').primaryKey().notNull(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    personId: text('person_id')
      .notNull()
      .references(() => hrPerson.id),
    payloadCipher: text('payload_cipher').notNull(),
    status: text('status').notNull().default('active'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('hr_family_member_person').on(t.companyId, t.personId, t.status),
    uniqueIndex('hr_family_member_identity').on(t.companyId, t.personId, t.id),
    check(
      'hr_family_member_state',
      sql`${t.status} in ('active','archived') and ${t.version}>0`
    ),
    check(
      'hr_family_member_encrypted',
      sql`substr(${t.payloadCipher},1,7)='enc:v1:' and length(${t.payloadCipher})>7`
    ),
  ]
);
