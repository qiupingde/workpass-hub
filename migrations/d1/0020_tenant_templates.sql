-- Additive only. Apply to a backed-up isolated database before enabling the code.
CREATE TABLE IF NOT EXISTS hr_tenant_role_policy (
  id text PRIMARY KEY NOT NULL, company_id text NOT NULL, role text NOT NULL,
  permissions_json text NOT NULL, version integer NOT NULL DEFAULT 1,
  template_id text, template_version integer,
  created_at integer NOT NULL, updated_at integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_tenant_role_company_role ON hr_tenant_role_policy(company_id, role);
CREATE TABLE IF NOT EXISTS hr_tenant_template_application (
  id text PRIMARY KEY NOT NULL, company_id text NOT NULL, template_id text NOT NULL,
  template_version integer NOT NULL, request_key text NOT NULL, payload_hash text NOT NULL,
  created_roles_json text NOT NULL, actor_user_id text NOT NULL, created_at integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_tenant_template_once ON hr_tenant_template_application(company_id, template_id, template_version);
CREATE UNIQUE INDEX IF NOT EXISTS hr_tenant_template_request ON hr_tenant_template_application(company_id, request_key);
CREATE TABLE IF NOT EXISTS hr_company_creation_request (
  id text PRIMARY KEY NOT NULL, user_id text NOT NULL, request_key text NOT NULL,
  payload_hash text NOT NULL, company_id text NOT NULL, created_at integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_company_creation_actor_key ON hr_company_creation_request(user_id, request_key);
CREATE TABLE IF NOT EXISTS hr_tenant_template_request_receipt (
  id text PRIMARY KEY NOT NULL, company_id text NOT NULL, request_key text NOT NULL,
  payload_hash text NOT NULL, application_id text NOT NULL, created_at integer NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_tenant_template_request_key ON hr_tenant_template_request_receipt(company_id, request_key);
