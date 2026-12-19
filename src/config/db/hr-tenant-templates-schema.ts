import {
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** Existing membership roles keep their identity and data scope. Policies only
 * customize the explicitly supported permissions inside that role's ceiling. */
export const hrTenantRolePolicy = sqliteTable(
  'hr_tenant_role_policy',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    role: text('role').notNull(),
    permissionsJson: text('permissions_json').notNull(),
    version: integer('version').notNull().default(1),
    templateId: text('template_id'),
    templateVersion: integer('template_version'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('hr_tenant_role_company_role').on(t.companyId, t.role)]
);

export const hrTenantTemplateApplication = sqliteTable(
  'hr_tenant_template_application',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    templateId: text('template_id').notNull(),
    templateVersion: integer('template_version').notNull(),
    requestKey: text('request_key').notNull(),
    payloadHash: text('payload_hash').notNull(),
    createdRolesJson: text('created_roles_json').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_tenant_template_once').on(
      t.companyId,
      t.templateId,
      t.templateVersion
    ),
    uniqueIndex('hr_tenant_template_request').on(t.companyId, t.requestKey),
  ]
);

/** Actor-scoped replay key is inserted in the same batch as company+admin. */
export const hrCompanyCreationRequest = sqliteTable(
  'hr_company_creation_request',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    requestKey: text('request_key').notNull(),
    payloadHash: text('payload_hash').notNull(),
    companyId: text('company_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_company_creation_actor_key').on(t.userId, t.requestKey),
  ]
);

/** Every successful retry key is bound, including reuse of an older application. */
export const hrTenantTemplateRequest = sqliteTable(
  'hr_tenant_template_request_receipt',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id').notNull(),
    requestKey: text('request_key').notNull(),
    payloadHash: text('payload_hash').notNull(),
    applicationId: text('application_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('hr_tenant_template_request_key').on(t.companyId, t.requestKey),
  ]
);
