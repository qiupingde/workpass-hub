CREATE TABLE hr_leave_source_month_assignment (
 id TEXT PRIMARY KEY NOT NULL,
 company_id TEXT NOT NULL REFERENCES hr_company(id),
 person_id TEXT NOT NULL REFERENCES hr_person(id),
 payroll_id TEXT NOT NULL REFERENCES hr_payroll(id),
 posting_id TEXT NOT NULL REFERENCES hr_leave_source_posting(id),
 correction_id TEXT NOT NULL REFERENCES hr_leave_source_correction(id),
 lineage_id TEXT NOT NULL REFERENCES hr_payroll_lineage(id),
 source_fingerprint TEXT NOT NULL CHECK(length(source_fingerprint)=64),
 posting_month TEXT NOT NULL CHECK(length(posting_month)=7 AND posting_month>='2000-01' AND posting_month<='2199-12' AND date(posting_month||'-01') IS NOT NULL AND strftime('%Y-%m',date(posting_month||'-01'))=posting_month),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0),
 status TEXT NOT NULL CHECK(status IN ('draft','cancelled','approved')),
 version INTEGER NOT NULL CHECK(version>0),
 created_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 proposer_period_confirmed INTEGER NOT NULL CHECK(proposer_period_confirmed=1),
 reviewer_period_confirmed INTEGER,
 reviewed_by TEXT,
 reviewed_at INTEGER,
 review_reason TEXT,
 CHECK((status='draft' AND reviewer_period_confirmed IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR (status IN ('approved','cancelled') AND reviewer_period_confirmed IS NOT NULL AND reviewer_period_confirmed=1 AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL AND length(trim(review_reason))>0)),
 CHECK(status<>'approved' OR reviewed_by<>created_by)
);
CREATE UNIQUE INDEX hr_leave_source_month_draft ON hr_leave_source_month_assignment(company_id,posting_id) WHERE status='draft';
CREATE INDEX hr_leave_source_month_lookup ON hr_leave_source_month_assignment(company_id,posting_month,status);
CREATE TRIGGER hr_leave_source_month_approved_no_update BEFORE UPDATE ON hr_leave_source_month_assignment WHEN OLD.status='approved' BEGIN SELECT RAISE(ABORT,'Approved source month assignment is immutable'); END;
CREATE TRIGGER hr_leave_source_month_approved_no_delete BEFORE DELETE ON hr_leave_source_month_assignment WHEN OLD.status='approved' BEGIN SELECT RAISE(ABORT,'Approved source month assignment is immutable'); END;

CREATE TABLE hr_leave_source_month_active (
 posting_id TEXT PRIMARY KEY NOT NULL REFERENCES hr_leave_source_posting(id),
 company_id TEXT NOT NULL REFERENCES hr_company(id),
 assignment_id TEXT NOT NULL REFERENCES hr_leave_source_month_assignment(id),
 activated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX hr_leave_source_month_active_assignment ON hr_leave_source_month_active(assignment_id);
CREATE TABLE hr_leave_source_month_revocation (
 id TEXT PRIMARY KEY NOT NULL,
 company_id TEXT NOT NULL REFERENCES hr_company(id),
 person_id TEXT NOT NULL REFERENCES hr_person(id),
 posting_id TEXT NOT NULL REFERENCES hr_leave_source_posting(id),
 assignment_id TEXT NOT NULL REFERENCES hr_leave_source_month_assignment(id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>0),
 status TEXT NOT NULL CHECK(status IN ('draft','cancelled','approved')),
 version INTEGER NOT NULL CHECK(version>0),
 created_by TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 proposer_period_confirmed INTEGER NOT NULL CHECK(proposer_period_confirmed=1),
 reviewer_period_confirmed INTEGER,
 reviewed_by TEXT,
 reviewed_at INTEGER,
 review_reason TEXT,
 CHECK((status='draft' AND reviewer_period_confirmed IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR (status IN ('approved','cancelled') AND reviewer_period_confirmed IS NOT NULL AND reviewer_period_confirmed=1 AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL AND length(trim(review_reason))>0)),
 CHECK(status<>'approved' OR reviewed_by<>created_by)
);
CREATE UNIQUE INDEX hr_leave_source_month_revocation_draft ON hr_leave_source_month_revocation(company_id,assignment_id) WHERE status='draft';
CREATE UNIQUE INDEX hr_leave_source_month_revocation_approved ON hr_leave_source_month_revocation(company_id,assignment_id) WHERE status='approved';
CREATE TRIGGER hr_leave_source_month_revocation_no_update BEFORE UPDATE ON hr_leave_source_month_revocation WHEN OLD.status='approved' BEGIN SELECT RAISE(ABORT,'Approved source month revocation is immutable'); END;
CREATE TRIGGER hr_leave_source_month_revocation_no_delete BEFORE DELETE ON hr_leave_source_month_revocation WHEN OLD.status='approved' BEGIN SELECT RAISE(ABORT,'Approved source month revocation is immutable'); END;

CREATE TRIGGER hr_leave_source_month_active_valid BEFORE INSERT ON hr_leave_source_month_active WHEN NOT EXISTS (SELECT 1 FROM hr_leave_source_month_assignment a JOIN hr_leave_source_posting p ON p.id=a.posting_id AND p.company_id=a.company_id AND p.person_id=a.person_id AND p.payroll_id=a.payroll_id AND p.correction_id=a.correction_id AND p.lineage_id=a.lineage_id AND p.target_fingerprint=a.source_fingerprint WHERE a.id=NEW.assignment_id AND a.company_id=NEW.company_id AND a.posting_id=NEW.posting_id AND a.status='approved') OR EXISTS (SELECT 1 FROM hr_leave_source_month_revocation r WHERE r.company_id=NEW.company_id AND r.assignment_id=NEW.assignment_id AND r.status='approved') BEGIN SELECT RAISE(ABORT,'Invalid active source month assignment'); END;
CREATE TRIGGER hr_leave_source_month_active_no_update BEFORE UPDATE ON hr_leave_source_month_active BEGIN SELECT RAISE(ABORT,'Active source month assignment cannot be changed'); END;
CREATE TRIGGER hr_leave_source_month_active_delete_guard BEFORE DELETE ON hr_leave_source_month_active WHEN NOT EXISTS (SELECT 1 FROM hr_leave_source_month_revocation r WHERE r.company_id=OLD.company_id AND r.assignment_id=OLD.assignment_id AND r.status='approved') BEGIN SELECT RAISE(ABORT,'Approved revocation required'); END;
