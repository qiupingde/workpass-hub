-- Encrypted correction storage only. No route is enabled by this migration.
CREATE UNIQUE INDEX hr_family_member_identity ON hr_family_member(company_id,person_id,id);
--> statement-breakpoint
CREATE TABLE hr_family_correction (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  member_id TEXT NOT NULL,
  member_version INTEGER NOT NULL,
  before_cipher TEXT NOT NULL,
  proposal_cipher TEXT NOT NULL,
  applicant_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  version INTEGER NOT NULL DEFAULT 1,
  reviewer_id TEXT,
  review_cipher TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  CONSTRAINT hr_family_correction_member_fk FOREIGN KEY(company_id,person_id,member_id) REFERENCES hr_family_member(company_id,person_id,id),
  CONSTRAINT hr_family_correction_encrypted CHECK(substr(before_cipher,1,7)='enc:v1:' AND length(before_cipher)>7 AND substr(proposal_cipher,1,7)='enc:v1:' AND length(proposal_cipher)>7 AND (review_cipher IS NULL OR (substr(review_cipher,1,7)='enc:v1:' AND length(review_cipher)>7))),
  CONSTRAINT hr_family_correction_state CHECK(member_version>0 AND version>0 AND ((status='pending' AND reviewer_id IS NULL AND review_cipher IS NULL AND decided_at IS NULL) OR (status IN ('approved','rejected') AND reviewer_id IS NOT NULL AND reviewer_id<>applicant_id AND review_cipher IS NOT NULL AND decided_at IS NOT NULL) OR (status='cancelled' AND reviewer_id IS NOT NULL AND reviewer_id=applicant_id AND review_cipher IS NOT NULL AND decided_at IS NOT NULL)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_family_correction_pending ON hr_family_correction(company_id,member_id) WHERE status='pending';
--> statement-breakpoint
CREATE INDEX hr_family_correction_queue ON hr_family_correction(company_id,status,created_at,id);
--> statement-breakpoint
CREATE INDEX hr_family_correction_owner ON hr_family_correction(company_id,person_id,created_at,id);
