CREATE TABLE `hr_clock_session` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`site_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`status` text DEFAULT 'open' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_one_open_clock` ON `hr_clock_session` (`company_id`,`person_id`) WHERE ended_at is null;--> statement-breakpoint
CREATE INDEX `hr_clock_company_start` ON `hr_clock_session` (`company_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `hr_face_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`template_cipher` text NOT NULL,
	`review_image_cipher` text,
	`model_version` text NOT NULL,
	`consent_version` text NOT NULL,
	`enrolled_at` integer NOT NULL,
	`reviewed_by` text,
	`reviewed_at` integer,
	`review_reason` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_face_company_person` ON `hr_face_profile` (`company_id`,`person_id`);--> statement-breakpoint
CREATE TABLE `hr_face_punch` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`site_id` text NOT NULL,
	`clock_session_id` text NOT NULL,
	`verification_session_id` text NOT NULL,
	`action` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`score` real NOT NULL,
	`liveness_status` text NOT NULL,
	`model_version` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`clock_session_id`) REFERENCES `hr_clock_session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`verification_session_id`) REFERENCES `hr_face_session`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_face_punch_verification` ON `hr_face_punch` (`verification_session_id`);--> statement-breakpoint
CREATE INDEX `hr_face_punch_person_time` ON `hr_face_punch` (`company_id`,`person_id`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `hr_face_session` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`purpose` text NOT NULL,
	`site_id` text,
	`profile_version` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`result_json` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `hr_face_session_owner` ON `hr_face_session` (`company_id`,`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `hr_leave_request` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`leave_type` text NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`review_reason` text DEFAULT '' NOT NULL,
	`reviewed_by` text,
	`reviewed_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_status" CHECK("hr_leave_request"."status" in ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "hr_leave_type" CHECK("hr_leave_request"."leave_type" in ('annual', 'sick', 'unpaid', 'other')),
	CONSTRAINT "hr_leave_dates" CHECK(julianday("hr_leave_request"."end_on") - julianday("hr_leave_request"."start_on") between 0 and 30)
);
--> statement-breakpoint
CREATE INDEX `hr_leave_company_person_dates` ON `hr_leave_request` (`company_id`,`person_id`,`start_on`,`end_on`);--> statement-breakpoint
CREATE INDEX `hr_leave_company_status` ON `hr_leave_request` (`company_id`,`status`,`created_at`);--> statement-breakpoint
ALTER TABLE `hr_membership` ADD `person_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `hr_member_company_person` ON `hr_membership` (`company_id`,`person_id`);