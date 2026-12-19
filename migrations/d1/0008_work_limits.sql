CREATE TABLE `hr_work_limit_day_revision` (
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`date` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_limit_day_revision_positive" CHECK("hr_work_limit_day_revision"."revision">0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_limit_day_identity` ON `hr_work_limit_day_revision` (`company_id`,`person_id`,`date`);--> statement-breakpoint
CREATE TABLE `hr_work_limit_evaluation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`action` text NOT NULL,
	`operation_json` text NOT NULL,
	`input_fingerprint` text NOT NULL,
	`targets_json` text NOT NULL,
	`policy_id` text,
	`result_json` text NOT NULL,
	`source_json` text NOT NULL,
	`source_fingerprint` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`policy_id`) REFERENCES `hr_work_limit_policy`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `hr_work_limit_evaluation_actor` ON `hr_work_limit_evaluation` (`company_id`,`actor_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `hr_work_limit_exception` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`evaluation_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_by` text NOT NULL,
	`reason` text NOT NULL,
	`review_reason` text,
	`reviewed_by` text,
	`created_at` integer NOT NULL,
	`reviewed_at` integer,
	`consumed_at` integer,
	`consumed_request_key` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`evaluation_id`) REFERENCES `hr_work_limit_evaluation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_limit_exception_state" CHECK("hr_work_limit_exception"."version">0 and "hr_work_limit_exception"."status" in ('pending','approved','rejected','cancelled','consumed') and ("hr_work_limit_exception"."status"<>'consumed' or ("hr_work_limit_exception"."consumed_at" is not null and "hr_work_limit_exception"."consumed_request_key" is not null)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_limit_exception_evaluation` ON `hr_work_limit_exception` (`evaluation_id`);--> statement-breakpoint
CREATE INDEX `hr_work_limit_exception_status` ON `hr_work_limit_exception` (`company_id`,`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `hr_work_limit_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_current` integer DEFAULT 0 NOT NULL,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`published_by` text,
	`published_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_limit_policy_state" CHECK("hr_work_limit_policy"."revision">0 and "hr_work_limit_policy"."version">0 and "hr_work_limit_policy"."status" in ('draft','published') and "hr_work_limit_policy"."is_current" in (0,1) and ("hr_work_limit_policy"."is_current"=0 or "hr_work_limit_policy"."status"='published'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_limit_policy_revision` ON `hr_work_limit_policy` (`company_id`,`revision`);--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_limit_policy_current` ON `hr_work_limit_policy` (`company_id`) WHERE is_current = 1;