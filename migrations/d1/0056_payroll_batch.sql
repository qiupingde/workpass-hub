-- Metadata for a bounded payroll batch. Does not create, approve or pay payroll.
CREATE TABLE hr_payroll_batch (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  created_by TEXT NOT NULL,
  create_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  window_json TEXT NOT NULL,
  item_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  cancel_key TEXT,
  cancel_hash TEXT,
  cancel_reason TEXT,
  cancelled_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT hr_payroll_batch_state CHECK (status in ('active','cancelled') and version>0 and item_count between 1 and 10 and length(input_hash)=64 and json_valid(window_json) and ((status='active' and cancel_key is null and cancel_hash is null and cancel_reason is null and cancelled_at is null) or (status='cancelled' and cancel_key is not null and cancel_hash is not null and length(cancel_hash)=64 and cancel_reason is not null and length(cancel_reason)>0 and cancelled_at is not null)))
);
CREATE UNIQUE INDEX hr_payroll_batch_create_key ON hr_payroll_batch(company_id, create_key);
CREATE UNIQUE INDEX hr_payroll_batch_cancel_key ON hr_payroll_batch(company_id, cancel_key);
CREATE INDEX hr_payroll_batch_owner ON hr_payroll_batch(company_id, created_by, created_at);

CREATE TABLE hr_payroll_batch_item (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  batch_id TEXT NOT NULL REFERENCES hr_payroll_batch(id),
  person_id TEXT NOT NULL REFERENCES hr_person(id),
  ordinal INTEGER NOT NULL,
  source_fingerprint TEXT NOT NULL,
  intent_fingerprint TEXT NOT NULL,
  pending_time_json TEXT NOT NULL,
  pending_acknowledged INTEGER NOT NULL,
  save_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CONSTRAINT hr_payroll_batch_item_state CHECK (ordinal between 0 and 9 and length(source_fingerprint)=64 and length(intent_fingerprint)=64 and length(save_key) between 8 and 120 and json_valid(pending_time_json) and pending_acknowledged in (0,1))
);
CREATE UNIQUE INDEX hr_payroll_batch_item_person ON hr_payroll_batch_item(company_id, batch_id, person_id);
CREATE UNIQUE INDEX hr_payroll_batch_item_order ON hr_payroll_batch_item(batch_id, ordinal);
CREATE UNIQUE INDEX hr_payroll_batch_item_save_key ON hr_payroll_batch_item(company_id, save_key);
