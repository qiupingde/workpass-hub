-- Reserved source proof. 0050 continues to reject roster mode, so no existing
-- request can create a proof until a separately reviewed release enables it.
CREATE TABLE hr_leave_roster_source_proof (
  request_id TEXT PRIMARY KEY NOT NULL REFERENCES hr_leave_managed_request(request_id),
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  snapshot_json TEXT NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER hr_leave_roster_source_proof_insert BEFORE INSERT ON hr_leave_roster_source_proof
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=NEW.request_id)
    THEN RAISE(ABORT, 'immutable roster source proof') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM hr_leave_managed_request m
    WHERE m.request_id=NEW.request_id AND m.company_id=NEW.company_id
      AND m.calculation_mode='roster' AND m.snapshot_json=NEW.snapshot_json
  ) THEN RAISE(ABORT, 'invalid roster source proof') END;
END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_roster_source_proof_update BEFORE UPDATE ON hr_leave_roster_source_proof
BEGIN SELECT RAISE(ABORT, 'immutable roster source proof'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_roster_source_proof_delete BEFORE DELETE ON hr_leave_roster_source_proof
BEGIN SELECT RAISE(ABORT, 'immutable roster source proof'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_roster_source_bound_request BEFORE UPDATE OF calculation_mode, snapshot_json, company_id, request_id ON hr_leave_managed_request
WHEN EXISTS (SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=OLD.request_id)
  AND (NEW.calculation_mode IS NOT OLD.calculation_mode OR NEW.snapshot_json IS NOT OLD.snapshot_json OR NEW.company_id IS NOT OLD.company_id OR NEW.request_id IS NOT OLD.request_id)
BEGIN SELECT RAISE(ABORT, 'immutable roster request source'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_roster_source_bound_request_insert BEFORE INSERT ON hr_leave_managed_request
WHEN EXISTS (SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=NEW.request_id)
BEGIN SELECT RAISE(ABORT, 'immutable roster request source'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_roster_source_bound_request_delete BEFORE DELETE ON hr_leave_managed_request
WHEN EXISTS (SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=OLD.request_id)
BEGIN SELECT RAISE(ABORT, 'immutable roster request source'); END;
