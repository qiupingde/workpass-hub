-- C3C additive planning entities. Existing roster rows retain NULL provenance; no old JSON is changed.

CREATE TABLE `hr_planning_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`key` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`published_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_planning_profile_state" CHECK("hr_planning_profile"."version">0 and "hr_planning_profile"."revision">0 and "hr_planning_profile"."status" in ('draft','published') and json_valid("hr_planning_profile"."definition_json"))
);

--> statement-breakpoint

CREATE UNIQUE INDEX `hr_planning_profile_revision` ON `hr_planning_profile` (`company_id`,`key`,`revision`);
--> statement-breakpoint

CREATE INDEX `hr_planning_profile_list` ON `hr_planning_profile` (`company_id`,`status`,`created_at`);
--> statement-breakpoint

CREATE TABLE `hr_planning_qualification` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`skill_id` text NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text,
	`status` text DEFAULT 'active' NOT NULL,
	`reason` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`confirmed_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`skill_id`) REFERENCES `hr_planning_skill`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_planning_qualification_state" CHECK("hr_planning_qualification"."version">0 and "hr_planning_qualification"."status" in ('active','revoked') and ("hr_planning_qualification"."end_on" is null or "hr_planning_qualification"."end_on">="hr_planning_qualification"."start_on"))
);

--> statement-breakpoint

CREATE INDEX `hr_planning_qualification_scope` ON `hr_planning_qualification` (`company_id`,`person_id`,`skill_id`,`start_on`,`end_on`);
--> statement-breakpoint

CREATE TABLE `hr_planning_run` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`name` text NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text NOT NULL,
	`profile_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`outcome` text DEFAULT 'not_generated' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`input_revision` integer DEFAULT 1 NOT NULL,
	`selection_json` text NOT NULL,
	`selection_hash` text NOT NULL,
	`input_json` text NOT NULL,
	`source_json` text DEFAULT 'null' NOT NULL,
	`result_json` text DEFAULT 'null' NOT NULL,
	`source_fingerprint` text,
	`manifest_hash` text,
	`reason` text NOT NULL,
	`review_reason` text,
	`plan_id` text,
	`reviewed_by` text,
	`published_by` text,
	`created_by` text NOT NULL,
	`captured_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`generated_at` integer,
	`reviewed_at` integer,
	`published_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `hr_planning_profile`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `hr_schedule_plan`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_planning_run_state" CHECK("hr_planning_run"."version">0 and "hr_planning_run"."input_revision">0 and "hr_planning_run"."start_on"<="hr_planning_run"."end_on" and julianday("hr_planning_run"."end_on")-julianday("hr_planning_run"."start_on")<31 and "hr_planning_run"."status" in ('draft','generated','reviewed','published','cancelled') and "hr_planning_run"."outcome" in ('not_generated','feasible','infeasible','search_exhausted','invalid_input') and ("hr_planning_run"."status" not in ('reviewed','published') or ("hr_planning_run"."outcome"='feasible' and "hr_planning_run"."manifest_hash" is not null and "hr_planning_run"."reviewed_by" is not null))),
	CONSTRAINT "hr_planning_run_json" CHECK(json_valid("hr_planning_run"."selection_json") and json_valid("hr_planning_run"."input_json") and json_valid("hr_planning_run"."source_json") and json_valid("hr_planning_run"."result_json") and json_array_length("hr_planning_run"."selection_json") between 1 and 100 and length(cast("hr_planning_run"."source_json" as blob))<=1900000 and length(cast("hr_planning_run"."result_json" as blob))<=1900000)
);

--> statement-breakpoint

CREATE UNIQUE INDEX `hr_planning_run_plan` ON `hr_planning_run` (`plan_id`);
--> statement-breakpoint

CREATE INDEX `hr_planning_run_list` ON `hr_planning_run` (`company_id`,`status`,`created_at`);
--> statement-breakpoint

CREATE TABLE `hr_planning_skill` (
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
	CONSTRAINT "hr_planning_skill_state" CHECK("hr_planning_skill"."version">0 and "hr_planning_skill"."status" in ('active','inactive'))
);

--> statement-breakpoint

CREATE UNIQUE INDEX `hr_planning_skill_code` ON `hr_planning_skill` (`company_id`,`code`);
--> statement-breakpoint
ALTER TABLE `hr_schedule_plan` ADD `origin_planning_run_id` text;
--> statement-breakpoint
ALTER TABLE `hr_schedule_plan_item` ADD `planned_site_id` text REFERENCES hr_site(id);
--> statement-breakpoint
ALTER TABLE `hr_schedule_plan_item` ADD `planning_provenance_json` text;