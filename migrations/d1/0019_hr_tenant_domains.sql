-- Additive migration. Back up and apply to an isolated copy before production deployment.
CREATE TABLE hr_tenant_domain (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  hostname TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  challenge TEXT NOT NULL,
  challenge_expires_at INTEGER NOT NULL,
  verified_at INTEGER,
  verification_expires_at INTEGER,
  last_checked_at INTEGER,
  last_verification_error TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CONSTRAINT hr_tenant_domain_state CHECK (
    status IN ('pending','verified','enabled','disabled') AND version > 0 AND
    (deleted_at IS NULL OR status='disabled') AND
    (status NOT IN ('verified','enabled') OR (verified_at IS NOT NULL AND verification_expires_at IS NOT NULL))
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_tenant_domain_hostname ON hr_tenant_domain(hostname) WHERE "hr_tenant_domain"."deleted_at" is null;
--> statement-breakpoint
CREATE INDEX hr_tenant_domain_company ON hr_tenant_domain(company_id);
