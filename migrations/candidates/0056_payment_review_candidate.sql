-- Isolated test candidate only. Not a deployment migration.
CREATE TABLE hr_payment_review_mode_candidate (
  company_id TEXT PRIMARY KEY NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  version INTEGER NOT NULL CHECK(version>0)
);
--> statement-breakpoint
CREATE TABLE hr_payment_review_candidate (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL,
  payroll_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  payroll_version INTEGER NOT NULL CHECK(payroll_version > 0),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  paid_on TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('bank','cash','paynow','other')),
  reference TEXT NOT NULL,
  maker_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','posted','cancelled','rejected')),
  version INTEGER NOT NULL CHECK(version > 0),
  checker_id TEXT,
  payment_id TEXT,
  decision_reason TEXT,
  created_at INTEGER NOT NULL,
  CHECK((status='pending' AND checker_id IS NULL AND payment_id IS NULL AND decision_reason IS NULL) OR
        (status='posted' AND checker_id IS NOT NULL AND payment_id IS NOT NULL AND checker_id <> maker_id AND decision_reason IS NULL) OR
        (status='rejected' AND checker_id IS NOT NULL AND checker_id <> maker_id AND payment_id IS NULL AND decision_reason IS NOT NULL AND length(trim(decision_reason))>0) OR
        (status='cancelled' AND checker_id IS NULL AND payment_id IS NULL AND decision_reason IS NOT NULL AND length(trim(decision_reason))>0))
);
--> statement-breakpoint
CREATE INDEX hr_payment_review_candidate_company ON hr_payment_review_candidate(company_id,payroll_id);
--> statement-breakpoint
CREATE TRIGGER hr_payment_review_candidate_new BEFORE INSERT ON hr_payment_review_candidate
WHEN NEW.status <> 'pending' OR NEW.version <> 1
BEGIN SELECT RAISE(ABORT,'payment review candidate must start pending'); END;
--> statement-breakpoint
CREATE TRIGGER hr_payment_review_candidate_no_delete BEFORE DELETE ON hr_payment_review_candidate
BEGIN SELECT RAISE(ABORT,'payment review candidate cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER hr_payment_review_candidate_transition BEFORE UPDATE ON hr_payment_review_candidate
WHEN OLD.status <> 'pending' OR NEW.version <> OLD.version+1 OR NEW.status NOT IN ('posted','rejected','cancelled')
 OR NEW.id IS NOT OLD.id OR NEW.company_id IS NOT OLD.company_id OR NEW.payroll_id IS NOT OLD.payroll_id
 OR NEW.person_id IS NOT OLD.person_id OR NEW.payroll_version IS NOT OLD.payroll_version OR NEW.amount_cents IS NOT OLD.amount_cents
 OR NEW.paid_on IS NOT OLD.paid_on OR NEW.method IS NOT OLD.method OR NEW.reference IS NOT OLD.reference
 OR NEW.maker_id IS NOT OLD.maker_id OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT,'payment review candidate is immutable'); END;
