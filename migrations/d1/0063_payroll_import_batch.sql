-- Reservation records only; do not create payroll or store the uploaded file.
CREATE TABLE hr_payroll_import_batch (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  created_by TEXT NOT NULL,
  request_key TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'reserved',
  created_at INTEGER NOT NULL,
  CONSTRAINT hr_payroll_import_batch_valid CHECK (
    length(id) between 1 and 100 and length(created_by) between 1 and 100 and
    length(request_key) between 8 and 120 and length(file_hash)=64 and
    file_hash not glob '*[^0-9a-f]*' and length(request_hash)=64 and
    request_hash not glob '*[^0-9a-f]*' and state='reserved'
  )
);
CREATE UNIQUE INDEX hr_payroll_import_batch_request ON hr_payroll_import_batch(company_id,request_key);
CREATE UNIQUE INDEX hr_payroll_import_batch_file ON hr_payroll_import_batch(company_id,file_hash);
CREATE INDEX hr_payroll_import_batch_actor ON hr_payroll_import_batch(company_id,created_by,created_at);
