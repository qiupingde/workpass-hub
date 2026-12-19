import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import { hrCompany } from './hr-core-schema';

/** Missing row means disabled. A persisted version is never reset or deleted. */
export const hrRosterLeaveFeature = sqliteTable(
  'hr_roster_leave_feature',
  {
    companyId: text('company_id')
      .primaryKey()
      .references(() => hrCompany.id),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    version: integer('version').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    check(
      'hr_roster_leave_feature_state',
      sql`${t.enabled} in (0,1) and ${t.version}>0`
    ),
  ]
);
