-- Isolated candidate only. Not a production migration; run only against synthetic test databases.
CREATE TABLE hr_leave_year_candidate (
  request_id TEXT PRIMARY KEY REFERENCES hr_leave_request(id),
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  policy_key TEXT NOT NULL,
  proof_json TEXT NOT NULL CHECK (json_valid(proof_json)),
  state TEXT NOT NULL CHECK (state IN ('pending','approved','released','revoked'))
);
--> statement-breakpoint
CREATE TABLE hr_leave_year_candidate_allocation (
  request_id TEXT NOT NULL REFERENCES hr_leave_year_candidate(request_id),
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  balance_id TEXT NOT NULL REFERENCES hr_leave_balance(id),
  year INTEGER NOT NULL CHECK(year BETWEEN 2000 AND 2199),
  minutes INTEGER NOT NULL CHECK(minutes > 0),
  PRIMARY KEY(request_id, year),
  UNIQUE(request_id, balance_id)
);
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_proof_immutable BEFORE UPDATE OF request_id,company_id,person_id,policy_key,proof_json ON hr_leave_year_candidate BEGIN SELECT RAISE(ABORT,'candidate proof immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_no_delete BEFORE DELETE ON hr_leave_year_candidate BEGIN SELECT RAISE(ABORT,'candidate proof immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_alloc_no_update BEFORE UPDATE ON hr_leave_year_candidate_allocation BEGIN SELECT RAISE(ABORT,'candidate allocation immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_alloc_no_delete BEFORE DELETE ON hr_leave_year_candidate_allocation BEGIN SELECT RAISE(ABORT,'candidate allocation immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_no_replace BEFORE INSERT ON hr_leave_year_candidate WHEN EXISTS(SELECT 1 FROM hr_leave_year_candidate WHERE request_id=NEW.request_id) BEGIN SELECT RAISE(ABORT,'candidate proof immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_proof_identity BEFORE INSERT ON hr_leave_year_candidate WHEN NOT EXISTS(SELECT 1 FROM hr_leave_request r WHERE r.id=NEW.request_id AND r.company_id=NEW.company_id AND r.person_id=NEW.person_id AND r.status='pending') BEGIN SELECT RAISE(ABORT,'candidate request identity mismatch'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_allocation_identity BEFORE INSERT ON hr_leave_year_candidate_allocation WHEN NOT EXISTS(SELECT 1 FROM hr_leave_year_candidate c JOIN hr_leave_balance b ON b.id=NEW.balance_id WHERE c.request_id=NEW.request_id AND c.company_id=NEW.company_id AND b.company_id=c.company_id AND b.person_id=c.person_id AND b.policy_key=c.policy_key AND b.year=NEW.year AND EXISTS(SELECT 1 FROM json_each(c.proof_json,'$.allocations') j WHERE json_extract(j.value,'$.year')=NEW.year AND json_extract(j.value,'$.balanceId')=NEW.balance_id AND json_extract(j.value,'$.minutes')=NEW.minutes)) BEGIN SELECT RAISE(ABORT,'candidate allocation mismatch'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_year_candidate_allocation_no_replace BEFORE INSERT ON hr_leave_year_candidate_allocation WHEN EXISTS(SELECT 1 FROM hr_leave_year_candidate_allocation WHERE request_id=NEW.request_id AND (year=NEW.year OR balance_id=NEW.balance_id)) BEGIN SELECT RAISE(ABORT,'candidate allocation immutable'); END;
