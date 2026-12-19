CREATE TABLE hr_leave_source_publication (
 id TEXT PRIMARY KEY NOT NULL,
 company_id TEXT NOT NULL REFERENCES hr_company(id),
 person_id TEXT NOT NULL REFERENCES hr_person(id),
 payroll_id TEXT NOT NULL REFERENCES hr_payroll(id),
 posting_id TEXT NOT NULL REFERENCES hr_leave_source_posting(id),
 correction_id TEXT NOT NULL REFERENCES hr_leave_source_correction(id),
 source_fingerprint TEXT NOT NULL CHECK(length(source_fingerprint)=64),
 revision INTEGER NOT NULL CHECK(revision>0),
 version INTEGER NOT NULL CHECK(version>0),
 status TEXT NOT NULL CHECK(status IN ('published','withdrawn')),
 published_at INTEGER NOT NULL,
 published_by TEXT NOT NULL,
 withdrawn_at INTEGER,
 withdrawn_by TEXT,
 withdrawal_reason TEXT,
 CHECK((status='published' AND withdrawn_at IS NULL AND withdrawn_by IS NULL AND withdrawal_reason IS NULL) OR (status='withdrawn' AND withdrawn_at IS NOT NULL AND withdrawn_by IS NOT NULL AND withdrawal_reason IS NOT NULL AND length(trim(withdrawal_reason))>0))
);
CREATE UNIQUE INDEX hr_leave_source_publication_revision ON hr_leave_source_publication(company_id,posting_id,revision);
CREATE UNIQUE INDEX hr_leave_source_publication_active ON hr_leave_source_publication(company_id,posting_id) WHERE status='published';
