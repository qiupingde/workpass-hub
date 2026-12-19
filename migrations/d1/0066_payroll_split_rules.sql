CREATE TABLE hr_payroll_split_rule (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  rule_key TEXT NOT NULL,
  revision INTEGER NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 1,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  lines_json TEXT NOT NULL,
  accounts_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  CONSTRAINT hr_payroll_split_rule_dates CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT hr_payroll_split_rule_revision_valid CHECK (revision > 0 AND version > 0 AND is_current IN (0,1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_payroll_split_rule_revision ON hr_payroll_split_rule(company_id,rule_key,revision);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_payroll_split_rule_current ON hr_payroll_split_rule(company_id,rule_key) WHERE is_current=1;
--> statement-breakpoint
CREATE INDEX hr_payroll_split_rule_person ON hr_payroll_split_rule(company_id,person_id,is_current);
