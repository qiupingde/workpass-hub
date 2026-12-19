CREATE TABLE hr_payroll_public_financial_snapshot (
 id TEXT PRIMARY KEY NOT NULL,
 company_id TEXT NOT NULL REFERENCES hr_company(id),
 person_id TEXT NOT NULL REFERENCES hr_person(id),
 payroll_id TEXT NOT NULL REFERENCES hr_payroll(id),
 publication_id TEXT NOT NULL REFERENCES hr_payroll_publication(id),
 revision INTEGER NOT NULL CHECK(revision>0),
 captured_at INTEGER NOT NULL,
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 published_by TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX hr_payroll_public_financial_lookup ON hr_payroll_public_financial_snapshot(company_id,payroll_id,publication_id,revision);
