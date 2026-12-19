-- Contact-profile requests do not change a person until an independent review.
CREATE TABLE hr_profile_change (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  applicant_id TEXT NOT NULL,
  person_version INTEGER NOT NULL,
  before_json TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  version INTEGER NOT NULL DEFAULT 1,
  reviewer_id TEXT,
  review_reason TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  CONSTRAINT hr_profile_change_state CHECK (person_version>0 and version>0 and json_valid(before_json) and json_valid(changes_json) and length(trim(reason))>0 and ((status='pending' and reviewer_id is null and review_reason is null and decided_at is null) or (status in ('approved','rejected','cancelled') and reviewer_id is not null and review_reason is not null and length(trim(review_reason))>0 and decided_at is not null)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_profile_change_pending ON hr_profile_change(company_id,person_id) WHERE status='pending';
--> statement-breakpoint
CREATE INDEX hr_profile_change_company_status ON hr_profile_change(company_id,status,created_at);
