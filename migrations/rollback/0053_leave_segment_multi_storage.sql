-- Roll back 0053 only, atomically, after verifying no later dependency and a
-- restorable backup. Never coerce roster data to fixed or delete segments.
CREATE TABLE _hr_leave_segment_0053_rollback_audit(valid INTEGER NOT NULL CHECK(valid=1));
--> statement-breakpoint
INSERT INTO _hr_leave_segment_0053_rollback_audit(valid)
SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_managed_request WHERE calculation_mode<>'fixed')
 OR EXISTS(SELECT 1 FROM hr_leave_roster_source_proof)
 OR EXISTS(SELECT 1 FROM hr_leave_segment WHERE business_date IS NOT NULL)
 OR EXISTS(SELECT 1 FROM hr_leave_segment GROUP BY request_id,date HAVING count(*)>1)
THEN 0 ELSE 1 END;
--> statement-breakpoint
DROP TABLE _hr_leave_segment_0053_rollback_audit;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_multi_delete;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_multi_update;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_multi_insert;
--> statement-breakpoint
DROP INDEX hr_leave_segment_request_date_start;
--> statement-breakpoint
DROP INDEX hr_leave_segment_request_date;
--> statement-breakpoint
CREATE UNIQUE INDEX hr_leave_segment_request_date ON hr_leave_segment(request_id,date);
