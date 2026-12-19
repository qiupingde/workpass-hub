-- Face references become versioned per person: one current (pending/active)
-- reference at a time, older references retained as metadata only (biometric
-- material is erased when a reference leaves the current state). Adds who
-- enrolled the reference, the consent notice record, and an attempt ledger for
-- failed/accepted captures (audit, HR review queue, replay and lockout checks).
DROP INDEX `hr_face_company_person`;
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_face_company_person_current` ON `hr_face_profile` (`company_id`,`person_id`) WHERE status in ('pending', 'active');
--> statement-breakpoint
CREATE INDEX `hr_face_profile_person_history` ON `hr_face_profile` (`company_id`,`person_id`,`enrolled_at`);
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `enrolled_by` text;
--> statement-breakpoint
UPDATE `hr_face_profile` SET `enrolled_by` = `user_id` WHERE `enrolled_by` IS NULL;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `enrollment_method` text DEFAULT 'self' NOT NULL;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `consent_json` text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `supersedes_id` text;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `previous_match` text;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `ended_by` text;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `ended_at` integer;
--> statement-breakpoint
ALTER TABLE `hr_face_profile` ADD `end_reason` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `hr_face_session` ADD `mode` text DEFAULT 'self' NOT NULL;
--> statement-breakpoint
CREATE TABLE `hr_face_attempt` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text,
	`purpose` text NOT NULL,
	`site_id` text,
	`outcome` text NOT NULL,
	`liveness_status` text,
	`score` real,
	`image_hash` text,
	`review_status` text DEFAULT 'none' NOT NULL,
	`reviewed_by` text,
	`reviewed_at` integer,
	`review_note` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `hr_face_attempt_review` ON `hr_face_attempt` (`company_id`,`review_status`,`created_at`);
--> statement-breakpoint
CREATE INDEX `hr_face_attempt_person_time` ON `hr_face_attempt` (`company_id`,`person_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `hr_face_attempt_image` ON `hr_face_attempt` (`company_id`,`image_hash`);
