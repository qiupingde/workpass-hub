CREATE TABLE hr_leave_attachment (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  request_id TEXT NOT NULL REFERENCES hr_leave_request(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  uploaded_by TEXT NOT NULL,
  client_upload_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_leave_attachment_upload ON hr_leave_attachment(company_id, uploaded_by, client_upload_id);
--> statement-breakpoint
CREATE INDEX hr_leave_attachment_request ON hr_leave_attachment(company_id, request_id, created_at);
