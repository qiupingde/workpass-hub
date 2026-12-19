import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const hrOnboardingFile = sqliteTable(
  'hr_onboarding_file',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    draftId: text('draft_id').notNull(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    kind: text('kind').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('hr_onboarding_file_draft').on(t.companyId, t.draftId)]
);
