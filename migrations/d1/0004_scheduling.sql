CREATE TABLE `hr_schedule_assignment` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`replaces_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `hr_schedule_shift`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_assignment_range" CHECK("hr_schedule_assignment"."start_on"<="hr_schedule_assignment"."end_on"),
	CONSTRAINT "hr_schedule_assignment_status" CHECK("hr_schedule_assignment"."status" in ('active','replaced','cancelled')),
	CONSTRAINT "hr_schedule_assignment_version" CHECK("hr_schedule_assignment"."version">0)
);
--> statement-breakpoint
CREATE INDEX `hr_schedule_assignment_person_dates` ON `hr_schedule_assignment` (`company_id`,`person_id`,`start_on`,`end_on`);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_assignment_replacement` ON `hr_schedule_assignment` (`company_id`,`replaces_id`);--> statement-breakpoint
CREATE TABLE `hr_schedule_shift` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`key` text NOT NULL,
	`code` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_current` integer DEFAULT false NOT NULL,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_shift_status" CHECK("hr_schedule_shift"."status" in ('draft','published')),
	CONSTRAINT "hr_schedule_shift_versions" CHECK("hr_schedule_shift"."revision">0 and "hr_schedule_shift"."version">0),
	CONSTRAINT "hr_schedule_shift_definition" CHECK(json_valid("hr_schedule_shift"."definition_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_shift_revision` ON `hr_schedule_shift` (`company_id`,`key`,`revision`);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_shift_current` ON `hr_schedule_shift` (`company_id`,`code`) WHERE is_current = 1;--> statement-breakpoint
CREATE INDEX `hr_schedule_shift_code` ON `hr_schedule_shift` (`company_id`,`code`);--> statement-breakpoint
CREATE TABLE `hr_schedule_snapshot` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`last_date` text NOT NULL,
	`assignment_id` text NOT NULL,
	`shift_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`preview_json` text NOT NULL,
	`status` text DEFAULT 'preview' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignment_id`) REFERENCES `hr_schedule_assignment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shift_id`) REFERENCES `hr_schedule_shift`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_snapshot_preview" CHECK("hr_schedule_snapshot"."status"='preview' and json_valid("hr_schedule_snapshot"."preview_json"))
);
--> statement-breakpoint
CREATE INDEX `hr_schedule_snapshot_person_date` ON `hr_schedule_snapshot` (`company_id`,`person_id`,`business_date`,`created_at`);