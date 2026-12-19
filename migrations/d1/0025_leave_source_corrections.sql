-- Draft tracking only. Does not unlock or alter historical payroll or leave.
CREATE TABLE `hr_leave_source_correction` (
 `id` text PRIMARY KEY NOT NULL,
 `company_id` text NOT NULL REFERENCES `hr_company`(`id`),
 `person_id` text NOT NULL REFERENCES `hr_person`(`id`),
 `request_id` text NOT NULL REFERENCES `hr_leave_request`(`id`),
 `revocation_id` text REFERENCES `hr_leave_revocation`(`id`),
 `kind` text NOT NULL,
 `status` text DEFAULT 'draft' NOT NULL,
 `source_fingerprint` text NOT NULL,
 `snapshot_json` text NOT NULL,
 `reason` text NOT NULL,
 `version` integer DEFAULT 1 NOT NULL,
 `created_by` text NOT NULL,
 `created_at` integer NOT NULL,
 `updated_at` integer NOT NULL,
 `cancelled_at` integer,
 `cancelled_by` text,
 `cancel_reason` text,
 CONSTRAINT `hr_leave_source_correction_kind` CHECK((`kind`='late_leave' AND `revocation_id` IS NULL) OR (`kind`='revocation' AND `revocation_id` IS NOT NULL)),
 CONSTRAINT `hr_leave_source_correction_state` CHECK((`status`='draft' AND `cancelled_at` IS NULL AND `cancelled_by` IS NULL AND `cancel_reason` IS NULL) OR (`status`='cancelled' AND `cancelled_at` IS NOT NULL AND `cancelled_by` IS NOT NULL AND length(`cancel_reason`)>0)),
 CONSTRAINT `hr_leave_source_correction_input` CHECK(`version`>0 AND length(`source_fingerprint`)=64 AND json_valid(`snapshot_json`) AND json_type(`snapshot_json`)='object' AND length(`reason`)>0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_source_correction_open` ON `hr_leave_source_correction` (`company_id`,`request_id`) WHERE "hr_leave_source_correction"."status"='draft';
--> statement-breakpoint
CREATE INDEX `hr_leave_source_correction_person` ON `hr_leave_source_correction` (`company_id`,`person_id`,`status`);
