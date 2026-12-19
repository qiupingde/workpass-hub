CREATE TABLE hr_advance_approval (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  advance_id TEXT NOT NULL REFERENCES hr_advance(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
  currency TEXT NOT NULL,
  occurred_on TEXT NOT NULL,
  advance_reason TEXT NOT NULL,
  advance_version INTEGER NOT NULL CHECK(advance_version > 0),
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason)) > 0)
);
CREATE UNIQUE INDEX hr_advance_approval_one ON hr_advance_approval(company_id, advance_id);
CREATE TRIGGER hr_advance_approval_no_update BEFORE UPDATE ON hr_advance_approval
BEGIN SELECT RAISE(ABORT, 'advance approval is immutable'); END;
CREATE TRIGGER hr_advance_approval_no_delete BEFORE DELETE ON hr_advance_approval
BEGIN SELECT RAISE(ABORT, 'advance approval is immutable'); END;
