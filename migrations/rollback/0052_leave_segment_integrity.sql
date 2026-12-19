-- Rollback of 0052 only. Apply as a single transaction or D1 batch after
-- verifying no later migration depends on these triggers. This does not alter
-- stored rows or indexes; retain and verify a database backup before use.
DROP TRIGGER hr_leave_segment_company_replace;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_person_replace;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_parent_replace;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_company_delete;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_company_update;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_person_delete;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_person_update;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_parent_delete;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_parent_update;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_integrity_update;
--> statement-breakpoint
DROP TRIGGER hr_leave_segment_integrity_insert;
