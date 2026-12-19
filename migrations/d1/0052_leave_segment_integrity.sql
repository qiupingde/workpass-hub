-- Phase 1 only: validate existing fixed-mode history before strengthening
-- segment writes. This migration does not enable roster mode, business dates,
-- or multiple segments per request/date. No historical row is rewritten.
-- Migrations must be applied as one atomic batch; a failed audit rolls back
-- the audit table and all subsequent DDL.
CREATE TABLE _hr_leave_segment_0052_audit (
  valid INTEGER NOT NULL CHECK(valid=1)
);
--> statement-breakpoint
INSERT INTO _hr_leave_segment_0052_audit(valid)
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM hr_leave_segment s
  LEFT JOIN hr_leave_request r ON r.id=s.request_id AND r.company_id=s.company_id
  LEFT JOIN hr_company c ON c.id=r.company_id
  LEFT JOIN hr_person p ON p.id=r.person_id AND p.company_id=r.company_id
  WHERE r.id IS NULL OR c.id IS NULL OR p.id IS NULL
    OR typeof(s.date)<>'text' OR length(s.date)<>10 OR date(s.date,'+0 days') IS NOT s.date
    OR s.business_date IS NOT NULL OR s.date<r.start_on OR s.date>r.end_on
    OR typeof(s.start_minute)<>'integer' OR typeof(s.end_minute)<>'integer' OR typeof(s.charge_minutes)<>'integer'
    OR s.start_minute<0 OR s.end_minute>1440 OR s.end_minute<=s.start_minute
    OR s.charge_minutes<>s.end_minute-s.start_minute
) THEN 0 ELSE 1 END;
--> statement-breakpoint
DROP TABLE _hr_leave_segment_0052_audit;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_integrity_insert BEFORE INSERT ON hr_leave_segment
BEGIN
  -- REPLACE can delete an existing row without firing DELETE triggers.
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM hr_leave_segment s WHERE s.id=NEW.id OR (
      s.request_id=NEW.request_id AND s.date=NEW.date AND (
        s.start_minute=NEW.start_minute OR NOT EXISTS (
          SELECT 1 FROM hr_leave_managed_request m JOIN hr_leave_roster_source_proof p
            ON p.request_id=m.request_id AND p.company_id=m.company_id AND p.snapshot_json=m.snapshot_json
          WHERE m.request_id=NEW.request_id AND m.company_id=NEW.company_id AND m.calculation_mode='roster'
        )
      )
    )
  ) THEN RAISE(ABORT,'leave segment cannot replace existing segment') END;
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM hr_leave_request r JOIN hr_company c ON c.id=r.company_id
      JOIN hr_person p ON p.id=r.person_id AND p.company_id=r.company_id
      WHERE r.id=NEW.request_id AND r.company_id=NEW.company_id
      AND (NEW.business_date IS NOT NULL OR (NEW.date>=r.start_on AND NEW.date<=r.end_on))
  ) THEN RAISE(ABORT,'leave segment parent or date mismatch') END;
  SELECT CASE WHEN typeof(NEW.date)<>'text' OR length(NEW.date)<>10 OR date(NEW.date,'+0 days') IS NOT NEW.date
    OR typeof(NEW.start_minute)<>'integer' OR typeof(NEW.end_minute)<>'integer' OR typeof(NEW.charge_minutes)<>'integer'
    OR NEW.start_minute<0 OR NEW.end_minute>1440 OR NEW.end_minute<=NEW.start_minute
    OR NEW.charge_minutes<>NEW.end_minute-NEW.start_minute
  THEN RAISE(ABORT,'invalid leave segment') END;
END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_integrity_update BEFORE UPDATE ON hr_leave_segment
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM hr_leave_request r JOIN hr_company c ON c.id=r.company_id
      JOIN hr_person p ON p.id=r.person_id AND p.company_id=r.company_id
      WHERE r.id=NEW.request_id AND r.company_id=NEW.company_id
      AND (NEW.business_date IS NOT NULL OR (NEW.date>=r.start_on AND NEW.date<=r.end_on))
  ) THEN RAISE(ABORT,'leave segment parent or date mismatch') END;
  SELECT CASE WHEN typeof(NEW.date)<>'text' OR length(NEW.date)<>10 OR date(NEW.date,'+0 days') IS NOT NEW.date
    OR typeof(NEW.start_minute)<>'integer' OR typeof(NEW.end_minute)<>'integer' OR typeof(NEW.charge_minutes)<>'integer'
    OR NEW.start_minute<0 OR NEW.end_minute>1440 OR NEW.end_minute<=NEW.start_minute
    OR NEW.charge_minutes<>NEW.end_minute-NEW.start_minute
  THEN RAISE(ABORT,'invalid leave segment') END;
END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_parent_update BEFORE UPDATE OF id,company_id,person_id,start_on,end_on ON hr_leave_request
WHEN EXISTS (
  SELECT 1 FROM hr_leave_segment s WHERE s.request_id=OLD.id
    AND (NEW.id IS NOT OLD.id OR s.company_id IS NOT NEW.company_id
      OR NOT EXISTS (SELECT 1 FROM hr_person p WHERE p.id=NEW.person_id AND p.company_id=NEW.company_id)
      OR (s.business_date IS NULL AND (s.date<NEW.start_on OR s.date>NEW.end_on)))
)
BEGIN SELECT RAISE(ABORT,'leave request change invalidates segments'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_parent_delete BEFORE DELETE ON hr_leave_request
WHEN EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.request_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'leave request has segments'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_person_update BEFORE UPDATE OF id,company_id ON hr_person
WHEN (NEW.id IS NOT OLD.id OR NEW.company_id IS NOT OLD.company_id)
  AND EXISTS (SELECT 1 FROM hr_leave_request r JOIN hr_leave_segment s ON s.request_id=r.id WHERE r.person_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'person change invalidates leave segments'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_person_delete BEFORE DELETE ON hr_person
WHEN EXISTS (SELECT 1 FROM hr_leave_request r JOIN hr_leave_segment s ON s.request_id=r.id WHERE r.person_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'person has leave segments'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_company_update BEFORE UPDATE OF id ON hr_company
WHEN NEW.id IS NOT OLD.id AND EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.company_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'company change invalidates leave segments'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_company_delete BEFORE DELETE ON hr_company
WHEN EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.company_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'company has leave segments'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_parent_replace BEFORE INSERT ON hr_leave_request
WHEN EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.request_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'leave request with segments cannot be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_person_replace BEFORE INSERT ON hr_person
WHEN EXISTS (SELECT 1 FROM hr_leave_request r JOIN hr_leave_segment s ON s.request_id=r.id WHERE r.person_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'person with leave segments cannot be replaced'); END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_company_replace BEFORE INSERT ON hr_company
WHEN EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.company_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'company with leave segments cannot be replaced'); END;
