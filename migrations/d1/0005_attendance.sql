-- M2-B immutable evidence, effective outcomes, private evidence and correction projections.
-- Existing hr_face_punch/hr_clock_session rows are preserved; legacy evidence is projected lazily with original timestamps.

CREATE TABLE `hr_attendance_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`uploaded_by` text NOT NULL,
	`client_upload_id` text NOT NULL,
	`purpose` text NOT NULL,
	`filename` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`storage_key` text NOT NULL,
	`event_id` text,
	`correction_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_attachment_purpose" CHECK("hr_attendance_attachment"."purpose" in ('event_photo','correction')),
	CONSTRAINT "hr_attendance_attachment_size" CHECK("hr_attendance_attachment"."size">0 and "hr_attendance_attachment"."size"<=3145728),
	CONSTRAINT "hr_attendance_attachment_parent" CHECK(not ("hr_attendance_attachment"."event_id" is not null and "hr_attendance_attachment"."correction_id" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_attachment_storage_key_unique` ON `hr_attendance_attachment` (`storage_key`);
--> statement-breakpoint
CREATE INDEX `hr_attendance_attachment_owner` ON `hr_attendance_attachment` (`company_id`,`uploaded_by`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_attachment_upload` ON `hr_attendance_attachment` (`company_id`,`uploaded_by`,`client_upload_id`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_calculation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`timezone` text NOT NULL,
	`stream_version` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`result_json` text NOT NULL,
	`source_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_calculation_json" CHECK(json_valid("hr_attendance_calculation"."result_json") and json_valid("hr_attendance_calculation"."source_json"))
);
--> statement-breakpoint
CREATE INDEX `hr_attendance_calculation_person` ON `hr_attendance_calculation` (`company_id`,`person_id`,`business_date`,`created_at`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_correction` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`timezone` text NOT NULL,
	`requested_by` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`source_fingerprint` text NOT NULL,
	`stream_version` integer NOT NULL,
	`before_json` text NOT NULL,
	`operations_json` text NOT NULL,
	`scope_json` text NOT NULL,
	`reason` text NOT NULL,
	`supersedes_id` text,
	`reviewed_by` text,
	`reviewed_at` integer,
	`review_reason` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_correction_state" CHECK("hr_attendance_correction"."status" in ('pending','approved','rejected','cancelled') and "hr_attendance_correction"."version">0 and json_valid("hr_attendance_correction"."before_json") and json_valid("hr_attendance_correction"."operations_json") and json_valid("hr_attendance_correction"."scope_json"))
);
--> statement-breakpoint
CREATE INDEX `hr_attendance_correction_queue` ON `hr_attendance_correction` (`company_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `hr_attendance_correction_person` ON `hr_attendance_correction` (`company_id`,`person_id`,`business_date`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_day` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`timezone` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`resolution_correction_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_day_state" CHECK("hr_attendance_day"."status" in ('active','placeholder','withdrawn','confirmed_not_worked') and "hr_attendance_day"."version">0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_day_person` ON `hr_attendance_day` (`company_id`,`person_id`,`business_date`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_event` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`installation_id` text NOT NULL,
	`client_event_id` text NOT NULL,
	`client_session_id` text NOT NULL,
	`server_clock_id` text,
	`expected_person_id` text NOT NULL,
	`kind` text NOT NULL,
	`site_id` text NOT NULL,
	`source` text NOT NULL,
	`device_captured_at` integer,
	`received_at` integer NOT NULL,
	`business_date` text NOT NULL,
	`timezone` text NOT NULL,
	`device_json` text NOT NULL,
	`location_json` text NOT NULL,
	`evidence_json` text DEFAULT '{}' NOT NULL,
	`payload_hash` text NOT NULL,
	`face_session_id` text,
	`legacy_face_punch_id` text,
	`correction_id` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_event_json" CHECK(json_valid("hr_attendance_event"."device_json") and json_valid("hr_attendance_event"."location_json") and json_valid("hr_attendance_event"."evidence_json")),
	CONSTRAINT "hr_attendance_event_kind" CHECK("hr_attendance_event"."kind" in ('clock_in','clock_out','break_start','break_end'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_event_client` ON `hr_attendance_event` (`company_id`,`actor_id`,`installation_id`,`client_event_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_event_face` ON `hr_attendance_event` (`face_session_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_event_legacy` ON `hr_attendance_event` (`legacy_face_punch_id`);
--> statement-breakpoint
CREATE INDEX `hr_attendance_event_person_day` ON `hr_attendance_event` (`company_id`,`person_id`,`business_date`,`received_at`);
--> statement-breakpoint
CREATE INDEX `hr_attendance_event_session` ON `hr_attendance_event` (`company_id`,`person_id`,`client_session_id`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_event_outcome` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`disposition` text NOT NULL,
	`effective_at` integer,
	`effective_kind` text NOT NULL,
	`effective_site_id` text NOT NULL,
	`time_authority` text NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	`clock_session_id` text,
	`correction_id` text,
	`location_result_json` text NOT NULL,
	`reason_codes_json` text DEFAULT '[]' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `hr_attendance_event`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`effective_site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`clock_session_id`) REFERENCES `hr_clock_session`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_outcome_state" CHECK("hr_attendance_event_outcome"."disposition" in ('accepted','review_required','rejected') and json_valid("hr_attendance_event_outcome"."location_result_json") and json_valid("hr_attendance_event_outcome"."reason_codes_json") and "hr_attendance_event_outcome"."version">0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_outcome_event` ON `hr_attendance_event_outcome` (`event_id`);
--> statement-breakpoint
CREATE INDEX `hr_attendance_outcome_person` ON `hr_attendance_event_outcome` (`company_id`,`person_id`,`disposition`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_fence` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`site_id` text NOT NULL,
	`key` text NOT NULL,
	`revision` integer NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_current` integer DEFAULT false NOT NULL,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_attendance_fence_definition" CHECK(json_valid("hr_attendance_fence"."definition_json") and "hr_attendance_fence"."status" in ('draft','published') and "hr_attendance_fence"."revision">0 and "hr_attendance_fence"."version">0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_fence_revision` ON `hr_attendance_fence` (`company_id`,`key`,`revision`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_fence_current` ON `hr_attendance_fence` (`company_id`,`site_id`) WHERE is_current = 1;
--> statement-breakpoint
CREATE TABLE `hr_attendance_stream` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_stream_person` ON `hr_attendance_stream` (`company_id`,`person_id`);
--> statement-breakpoint
CREATE TABLE `hr_attendance_timesheet_link` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`calculation_id` text,
	`clock_session_id` text,
	`source_key` text NOT NULL,
	`timesheet_id` text NOT NULL,
	`timesheet_version` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`calculation_id`) REFERENCES `hr_attendance_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`clock_session_id`) REFERENCES `hr_clock_session`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_timesheet_source` ON `hr_attendance_timesheet_link` (`company_id`,`source_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_timesheet_target` ON `hr_attendance_timesheet_link` (`timesheet_id`);
