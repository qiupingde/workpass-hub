-- Per-company face attendance policy. Missing row preserves existing behavior.
CREATE TABLE hr_attendance_face_policy (
  company_id TEXT PRIMARY KEY NOT NULL REFERENCES hr_company(id),
  mode TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT hr_attendance_face_policy_valid CHECK (mode IN ('automatic','review') AND version > 0)
);
