-- Isolated test candidate only. Not a deployment migration.
-- Number 0057 is occupied by the official profile-change migration; rebase and revalidate before any future release.
CREATE TABLE hr_bank_inflight_review_candidate (
  company_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  payroll_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  item_version INTEGER NOT NULL CHECK(item_version > 0),
  mode_version INTEGER NOT NULL CHECK(mode_version > 0),
  snapshot_encrypted TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  artifact_checksum TEXT NOT NULL,
  artifact_encrypted TEXT NOT NULL,
  batch_creator TEXT NOT NULL,
  artifact_creator TEXT NOT NULL,
  PRIMARY KEY(company_id,batch_id,item_id,mode_version)
);
--> statement-breakpoint
CREATE TRIGGER hr_bank_inflight_candidate_no_update BEFORE UPDATE ON hr_bank_inflight_review_candidate
BEGIN SELECT RAISE(ABORT,'in-flight snapshot is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_bank_inflight_candidate_no_delete BEFORE DELETE ON hr_bank_inflight_review_candidate
BEGIN SELECT RAISE(ABORT,'in-flight snapshot is immutable'); END;
--> statement-breakpoint
CREATE TABLE hr_bank_recovery_review_candidate (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  payroll_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  item_version INTEGER NOT NULL CHECK(item_version > 0),
  mode_version INTEGER NOT NULL CHECK(mode_version > 0),
  paid_on TEXT NOT NULL,
  bank_reference TEXT NOT NULL,
  evidence_reference TEXT NOT NULL,
  submission_actor TEXT NOT NULL,
  submission_reference TEXT NOT NULL,
  submission_evidence TEXT NOT NULL,
  submission_at INTEGER NOT NULL,
  maker_id TEXT NOT NULL,
  maker_membership_id TEXT NOT NULL,
  maker_role TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','posted','cancelled','rejected')),
  version INTEGER NOT NULL CHECK(version > 0),
  checker_id TEXT,
  payment_id TEXT,
  reason TEXT,
  created_at INTEGER NOT NULL,
  CHECK((status='pending' AND checker_id IS NULL AND payment_id IS NULL AND reason IS NULL) OR
        (status='posted' AND checker_id IS NOT NULL AND checker_id<>maker_id AND payment_id IS NOT NULL AND reason IS NULL) OR
        (status='cancelled' AND checker_id IS NULL AND payment_id IS NULL AND reason IS NOT NULL AND length(trim(reason))>0) OR
        (status='rejected' AND checker_id IS NOT NULL AND checker_id<>maker_id AND payment_id IS NULL AND reason IS NOT NULL AND length(trim(reason))>0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_bank_recovery_one_pending_candidate ON hr_bank_recovery_review_candidate(company_id,batch_id,item_id,mode_version) WHERE status='pending';
--> statement-breakpoint
CREATE TRIGGER hr_bank_recovery_candidate_new BEFORE INSERT ON hr_bank_recovery_review_candidate
WHEN NEW.status <> 'pending' OR NEW.version <> 1
BEGIN SELECT RAISE(ABORT,'bank recovery must start pending'); END;
--> statement-breakpoint
CREATE TRIGGER hr_bank_recovery_candidate_no_delete BEFORE DELETE ON hr_bank_recovery_review_candidate
BEGIN SELECT RAISE(ABORT,'bank recovery cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER hr_bank_recovery_candidate_transition BEFORE UPDATE ON hr_bank_recovery_review_candidate
WHEN OLD.status <> 'pending' OR NEW.version <> OLD.version+1 OR NEW.status NOT IN ('posted','rejected','cancelled')
 OR NEW.id IS NOT OLD.id OR NEW.company_id IS NOT OLD.company_id OR NEW.batch_id IS NOT OLD.batch_id
 OR NEW.item_id IS NOT OLD.item_id OR NEW.payroll_id IS NOT OLD.payroll_id OR NEW.person_id IS NOT OLD.person_id
 OR NEW.amount_cents IS NOT OLD.amount_cents OR NEW.item_version IS NOT OLD.item_version OR NEW.mode_version IS NOT OLD.mode_version OR NEW.paid_on IS NOT OLD.paid_on
 OR NEW.bank_reference IS NOT OLD.bank_reference OR NEW.evidence_reference IS NOT OLD.evidence_reference
 OR NEW.submission_actor IS NOT OLD.submission_actor OR NEW.submission_reference IS NOT OLD.submission_reference OR NEW.submission_evidence IS NOT OLD.submission_evidence OR NEW.submission_at IS NOT OLD.submission_at
 OR NEW.maker_id IS NOT OLD.maker_id OR NEW.maker_membership_id IS NOT OLD.maker_membership_id OR NEW.maker_role IS NOT OLD.maker_role OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT,'bank recovery is immutable'); END;
