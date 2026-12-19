import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Work in progress only: a draft does not create a person until explicitly committed. */
export const hrOnboardingDraft = sqliteTable(
  'hr_onboarding_draft',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    origin: text('origin').notNull(),
    step: text('step').notNull().default('source'),
    status: text('status').notNull().default('draft'),
    dataJson: text('data_json').notNull().default('{}'),
    policyJson: text('policy_json').notNull().default('{}'),
    profileGuardVersion: integer('profile_guard_version').notNull().default(0),
    sourceFileId: text('source_file_id'),
    secondarySourceFileId: text('secondary_source_file_id'),
    documentId: text('document_id'),
    secondaryDocumentId: text('secondary_document_id'),
    version: integer('version').notNull().default(1),
    personId: text('person_id'),
    applicationId: text('application_id'),
    committedAt: integer('committed_at'),
    createdBy: text('created_by').notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('hr_onboarding_company_status').on(t.companyId, t.status)]
);

export type HrOnboardingDraft = typeof hrOnboardingDraft.$inferSelect;

export const hrOnboardingPolicy = sqliteTable('hr_onboarding_policy', {
  companyId: text('company_id').primaryKey(),
  version: integer('version').notNull(),
  rulesJson: text('rules_json').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
