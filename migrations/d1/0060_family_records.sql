-- Family records are encrypted and opt-in per tenant; no existing data is changed.
CREATE TABLE hr_family_policy (
  company_id TEXT PRIMARY KEY NOT NULL REFERENCES hr_company(id),
  enabled INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT hr_family_policy_state CHECK(enabled IN (0,1) AND version>0)
);
--> statement-breakpoint
CREATE TABLE hr_family_member (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  payload_cipher TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT hr_family_member_state CHECK(status IN ('active','archived') AND version>0),
  CONSTRAINT hr_family_member_encrypted CHECK(substr(payload_cipher,1,7)='enc:v1:' AND length(payload_cipher)>7)
);
--> statement-breakpoint
CREATE INDEX hr_family_member_person ON hr_family_member(company_id,person_id,status);
