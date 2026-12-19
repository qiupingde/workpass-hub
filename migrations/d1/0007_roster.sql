CREATE TABLE `hr_schedule_day_control` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`locked` integer DEFAULT false NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_control_state" CHECK("hr_schedule_day_control"."version">0 and "hr_schedule_day_control"."locked" in (0,1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_control_day` ON `hr_schedule_day_control` (`company_id`,`person_id`,`business_date`);--> statement-breakpoint
CREATE TABLE `hr_schedule_plan` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`key` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`input_revision` integer DEFAULT 1 NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`name` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text,
	`source_label` text NOT NULL,
	`source_plan_id` text,
	`start_on` text NOT NULL,
	`end_on` text NOT NULL,
	`capture_json` text NOT NULL,
	`selection_hash` text NOT NULL,
	`captured_at` integer NOT NULL,
	`template_json` text DEFAULT 'null' NOT NULL,
	`exclusions_json` text NOT NULL,
	`copy_json` text DEFAULT 'null' NOT NULL,
	`reason` text NOT NULL,
	`item_count` integer NOT NULL,
	`preview_cursor` integer DEFAULT 0 NOT NULL,
	`manifest_hash` text,
	`published_at` integer,
	`published_by` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_plan_state" CHECK("hr_schedule_plan"."status" in ('draft','published','cancelled') and "hr_schedule_plan"."kind" in ('apply','copy','withdraw') and "hr_schedule_plan"."source_kind" in ('day_override','person','team','site') and "hr_schedule_plan"."version">0 and "hr_schedule_plan"."input_revision">0 and "hr_schedule_plan"."revision">0 and "hr_schedule_plan"."start_on"<="hr_schedule_plan"."end_on" and "hr_schedule_plan"."item_count">0 and "hr_schedule_plan"."item_count"<=5000 and "hr_schedule_plan"."preview_cursor">=0 and "hr_schedule_plan"."preview_cursor"<="hr_schedule_plan"."item_count"),
	CONSTRAINT "hr_schedule_plan_json" CHECK(json_valid("hr_schedule_plan"."capture_json") and json_valid("hr_schedule_plan"."template_json") and json_valid("hr_schedule_plan"."exclusions_json") and json_valid("hr_schedule_plan"."copy_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_plan_revision` ON `hr_schedule_plan` (`company_id`,`key`,`revision`);--> statement-breakpoint
CREATE INDEX `hr_schedule_plan_list` ON `hr_schedule_plan` (`company_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `hr_schedule_plan_item` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`person_id` text NOT NULL,
	`business_date` text NOT NULL,
	`ordinal` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`target_json` text DEFAULT 'null' NOT NULL,
	`override_json` text DEFAULT 'null' NOT NULL,
	`eligibility_json` text NOT NULL,
	`replacements_json` text DEFAULT '[]' NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	`exclusion_reason` text,
	`is_day_override` integer DEFAULT false NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`lifecycle` text DEFAULT 'staged' NOT NULL,
	`planned_assignment_id` text NOT NULL,
	`assignment_id` text,
	`replaced_by_item_id` text,
	`preview_json` text DEFAULT 'null' NOT NULL,
	`validation_revision` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `hr_schedule_plan`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assignment_id`) REFERENCES `hr_schedule_assignment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_item_state" CHECK("hr_schedule_plan_item"."version">0 and "hr_schedule_plan_item"."ordinal">=0 and "hr_schedule_plan_item"."validation_revision">=0 and "hr_schedule_plan_item"."excluded" in (0,1) and "hr_schedule_plan_item"."is_day_override" in (0,1) and "hr_schedule_plan_item"."lifecycle" in ('staged','active','replaced','withdrawn') and ("hr_schedule_plan_item"."assignment_id" is null or "hr_schedule_plan_item"."assignment_id"="hr_schedule_plan_item"."planned_assignment_id") and ("hr_schedule_plan_item"."lifecycle"<>'staged' or "hr_schedule_plan_item"."assignment_id" is null)),
	CONSTRAINT "hr_schedule_item_json" CHECK(json_valid("hr_schedule_plan_item"."target_json") and json_valid("hr_schedule_plan_item"."override_json") and json_valid("hr_schedule_plan_item"."eligibility_json") and json_valid("hr_schedule_plan_item"."replacements_json") and json_valid("hr_schedule_plan_item"."preview_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_item_day` ON `hr_schedule_plan_item` (`plan_id`,`person_id`,`business_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_item_ordinal` ON `hr_schedule_plan_item` (`plan_id`,`ordinal`);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_item_assignment` ON `hr_schedule_plan_item` (`assignment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_item_planned_assignment` ON `hr_schedule_plan_item` (`planned_assignment_id`);--> statement-breakpoint
CREATE INDEX `hr_schedule_item_candidates` ON `hr_schedule_plan_item` (`company_id`,`person_id`,`business_date`,`lifecycle`);--> statement-breakpoint
CREATE TABLE `hr_schedule_team` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_team_state" CHECK("hr_schedule_team"."version">0 and "hr_schedule_team"."status" in ('active','inactive'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_team_code` ON `hr_schedule_team` (`company_id`,`code`);--> statement-breakpoint
CREATE TABLE `hr_schedule_team_member` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`team_id` text NOT NULL,
	`person_id` text NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`reason` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team_id`) REFERENCES `hr_schedule_team`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_schedule_member_state" CHECK("hr_schedule_team_member"."version">0 and "hr_schedule_team_member"."status" in ('active','cancelled') and ("hr_schedule_team_member"."end_on" is null or "hr_schedule_team_member"."end_on">="hr_schedule_team_member"."start_on"))
);
--> statement-breakpoint
CREATE INDEX `hr_schedule_member_range` ON `hr_schedule_team_member` (`company_id`,`team_id`,`person_id`,`start_on`,`end_on`);--> statement-breakpoint
ALTER TABLE `hr_schedule_assignment` ADD `origin_plan_item_id` text REFERENCES hr_schedule_plan_item(id);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_schedule_assignment_origin` ON `hr_schedule_assignment` (`origin_plan_item_id`);