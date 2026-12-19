CREATE TABLE hr_payroll_split_plan (
 id TEXT PRIMARY KEY NOT NULL,
 company_id TEXT NOT NULL REFERENCES hr_company(id),
 person_id TEXT NOT NULL REFERENCES hr_person(id),
 payroll_id TEXT NOT NULL REFERENCES hr_payroll(id),
 payroll_version INTEGER NOT NULL,
 rule_id TEXT NOT NULL REFERENCES hr_payroll_split_rule(id),
 rule_version INTEGER NOT NULL,
 rule_revision INTEGER NOT NULL,
 payment_on TEXT NOT NULL,
 amount_cents INTEGER NOT NULL,
 snapshot_json TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'draft',
 cancelled_by TEXT,
 cancelled_at INTEGER,
 version INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 created_by TEXT NOT NULL,
 CONSTRAINT hr_payroll_split_plan_status CHECK (status IN ('draft','cancelled')),
 CONSTRAINT hr_payroll_split_plan_amount CHECK (amount_cents > 0 AND amount_cents <= 100000000 AND payroll_version > 0 AND rule_version > 0 AND rule_revision > 0)
);
--> statement-breakpoint
CREATE INDEX hr_payroll_split_plan_payroll ON hr_payroll_split_plan(company_id,payroll_id,created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_payroll_split_plan_open ON hr_payroll_split_plan(company_id,payroll_id) WHERE status='draft';
