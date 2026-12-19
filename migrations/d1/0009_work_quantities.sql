CREATE TABLE `hr_work_adjustment_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`effective_from` text NOT NULL,
	`effective_until` text,
	`deactivated_from` text,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`published_by` text,
	`published_at` integer,
	`retired_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_adjustment_state" CHECK("hr_work_adjustment_policy"."version">0 and "hr_work_adjustment_policy"."revision">0 and "hr_work_adjustment_policy"."status" in ('draft','published') and json_valid("hr_work_adjustment_policy"."definition_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_adjustment_revision` ON `hr_work_adjustment_policy` (`company_id`,`policy_key`,`revision`);--> statement-breakpoint
CREATE INDEX `hr_work_adjustment_dates` ON `hr_work_adjustment_policy` (`company_id`,`status`,`effective_from`);--> statement-breakpoint
CREATE TABLE `hr_work_allowance_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`effective_from` text NOT NULL,
	`effective_until` text,
	`deactivated_from` text,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`published_by` text,
	`published_at` integer,
	`retired_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_allowance_state" CHECK("hr_work_allowance_policy"."version">0 and "hr_work_allowance_policy"."revision">0 and "hr_work_allowance_policy"."status" in ('draft','published') and json_valid("hr_work_allowance_policy"."definition_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_allowance_revision` ON `hr_work_allowance_policy` (`company_id`,`policy_key`,`revision`);--> statement-breakpoint
CREATE INDEX `hr_work_allowance_dates` ON `hr_work_allowance_policy` (`company_id`,`status`,`effective_from`);--> statement-breakpoint
CREATE TABLE `hr_work_quantity_claim` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`statement_id` text NOT NULL,
	`claim_key` text NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`source_json` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`statement_id`) REFERENCES `hr_work_quantity_statement`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_quantity_claim_state" CHECK("hr_work_quantity_claim"."active" in (0,1) and json_valid("hr_work_quantity_claim"."source_json"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_quantity_active_claim` ON `hr_work_quantity_claim` (`company_id`,`person_id`,`claim_key`) WHERE active = 1;--> statement-breakpoint
CREATE INDEX `hr_work_quantity_claim_statement` ON `hr_work_quantity_claim` (`statement_id`);--> statement-breakpoint
CREATE TABLE `hr_work_quantity_line` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`statement_id` text NOT NULL,
	`line_index` integer NOT NULL,
	`kind` text NOT NULL,
	`date` text NOT NULL,
	`adjustment_policy_id` text,
	`allowance_policy_id` text,
	`content_json` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`statement_id`) REFERENCES `hr_work_quantity_statement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`adjustment_policy_id`) REFERENCES `hr_work_adjustment_policy`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`allowance_policy_id`) REFERENCES `hr_work_allowance_policy`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_quantity_line_state" CHECK("hr_work_quantity_line"."line_index">=0 and json_valid("hr_work_quantity_line"."content_json") and (("hr_work_quantity_line"."kind"='adjustment' and "hr_work_quantity_line"."adjustment_policy_id" is not null and "hr_work_quantity_line"."allowance_policy_id" is null) or ("hr_work_quantity_line"."kind"='allowance' and "hr_work_quantity_line"."allowance_policy_id" is not null and "hr_work_quantity_line"."adjustment_policy_id" is null)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_work_quantity_line_order` ON `hr_work_quantity_line` (`statement_id`,`line_index`);--> statement-breakpoint
CREATE TABLE `hr_work_quantity_statement` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`source_fingerprint` text NOT NULL,
	`source_json` text NOT NULL,
	`result_json` text NOT NULL,
	`scope_json` text NOT NULL,
	`replaces_id` text,
	`replaced_by_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`confirmed_by` text,
	`confirmed_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`replaces_id`) REFERENCES `hr_work_quantity_statement`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`replaced_by_id`) REFERENCES `hr_work_quantity_statement`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_work_quantity_statement_state" CHECK("hr_work_quantity_statement"."version">0 and "hr_work_quantity_statement"."status" in ('draft','confirmed','cancelled','superseded') and "hr_work_quantity_statement"."start_on"<="hr_work_quantity_statement"."end_on" and json_valid("hr_work_quantity_statement"."source_json") and json_valid("hr_work_quantity_statement"."result_json") and json_valid("hr_work_quantity_statement"."scope_json") and ("hr_work_quantity_statement"."status" not in ('confirmed','superseded') or ("hr_work_quantity_statement"."confirmed_at" is not null and "hr_work_quantity_statement"."confirmed_by" is not null)))
);
--> statement-breakpoint
CREATE INDEX `hr_work_quantity_person_period` ON `hr_work_quantity_statement` (`company_id`,`person_id`,`start_on`,`end_on`);