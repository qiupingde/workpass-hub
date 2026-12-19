import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import { hrCompany } from './hr-core-schema';

export const hrTenantDomain = sqliteTable(
  'hr_tenant_domain',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => hrCompany.id),
    hostname: text('hostname').notNull(),
    status: text('status').notNull().default('pending'),
    challenge: text('challenge').notNull(),
    challengeExpiresAt: integer('challenge_expires_at').notNull(),
    verifiedAt: integer('verified_at'),
    verificationExpiresAt: integer('verification_expires_at'),
    lastCheckedAt: integer('last_checked_at'),
    lastVerificationError: text('last_verification_error'),
    version: integer('version').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    uniqueIndex('hr_tenant_domain_hostname')
      .on(t.hostname)
      .where(sql`${t.deletedAt} is null`),
    index('hr_tenant_domain_company').on(t.companyId),
    check(
      'hr_tenant_domain_state',
      sql`${t.status} in ('pending','verified','enabled','disabled') and ${t.version}>0 and (${t.deletedAt} is null or ${t.status}='disabled') and (${t.status} not in ('verified','enabled') or (${t.verifiedAt} is not null and ${t.verificationExpiresAt} is not null))`
    ),
  ]
);

export type TenantDomainRow = typeof hrTenantDomain.$inferSelect;
