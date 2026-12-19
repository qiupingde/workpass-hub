-- M3A: exact payroll adoption/publication. Existing payroll JSON and monetary values remain untouched.
--> statement-breakpoint
CREATE TABLE `hr_payroll_acknowledgement` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`user_id` text NOT NULL,
	`publication_id` text NOT NULL,
	`publication_version` integer NOT NULL,
	`acknowledged_at` integer NOT NULL,
	`request_key` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`publication_id`) REFERENCES `hr_payroll_publication`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_ack_version" CHECK("hr_payroll_acknowledgement"."publication_version">0)
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_ack_actor` ON `hr_payroll_acknowledgement` (`company_id`,`publication_id`,`user_id`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_calculation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`payroll_id` text NOT NULL,
	`revision` integer NOT NULL,
	`source_fingerprint` text NOT NULL,
	`intent_fingerprint` text NOT NULL,
	`input_json` text NOT NULL,
	`source_json` text NOT NULL,
	`result_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_calculation_revision_positive" CHECK("hr_payroll_calculation"."revision">0),
	CONSTRAINT "hr_payroll_calculation_json" CHECK(json_valid("hr_payroll_calculation"."input_json") and json_valid("hr_payroll_calculation"."source_json") and json_valid("hr_payroll_calculation"."result_json")),
	CONSTRAINT "hr_payroll_calculation_fingerprints" CHECK(length("hr_payroll_calculation"."source_fingerprint")=64 and length("hr_payroll_calculation"."intent_fingerprint")=64)
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_calculation_revision` ON `hr_payroll_calculation` (`company_id`,`payroll_id`,`revision`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_calculation_person` ON `hr_payroll_calculation` (`company_id`,`person_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_calculation_line` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`calculation_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`component_key` text NOT NULL,
	`type` text NOT NULL,
	`category` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`line_json` text NOT NULL,
	`source_keys_json` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`calculation_id`) REFERENCES `hr_payroll_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_line_values" CHECK("hr_payroll_calculation_line"."ordinal">=0 and "hr_payroll_calculation_line"."type" in ('earning','deduction') and "hr_payroll_calculation_line"."amount_cents">=0 and "hr_payroll_calculation_line"."amount_cents"<=100000000),
	CONSTRAINT "hr_payroll_line_json" CHECK(json_valid("hr_payroll_calculation_line"."line_json") and json_valid("hr_payroll_calculation_line"."source_keys_json") and json_type("hr_payroll_calculation_line"."source_keys_json")='array')
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_line_ordinal` ON `hr_payroll_calculation_line` (`calculation_id`,`ordinal`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_line_component` ON `hr_payroll_calculation_line` (`calculation_id`,`component_key`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_period` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`period` text NOT NULL,
	`state` text NOT NULL,
	`current_payroll_id` text,
	`chain_revision` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`current_payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_period_date" CHECK(length("hr_payroll_period"."period")=7 and "hr_payroll_period"."period">='2000-01' and "hr_payroll_period"."period"<='2199-12' and date("hr_payroll_period"."period"||'-01','+0 days') is not null and strftime('%Y-%m',date("hr_payroll_period"."period"||'-01'))="hr_payroll_period"."period"),
	CONSTRAINT "hr_payroll_period_state" CHECK(("hr_payroll_period"."state"='active' and "hr_payroll_period"."current_payroll_id" is not null) or ("hr_payroll_period"."state" in ('open','reconciliation_required') and "hr_payroll_period"."current_payroll_id" is null)),
	CONSTRAINT "hr_payroll_period_version" CHECK("hr_payroll_period"."version">0 and "hr_payroll_period"."chain_revision">=0)
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_period_owner` ON `hr_payroll_period` (`company_id`,`person_id`,`period`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`revision` integer NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`effective_from` text NOT NULL,
	`effective_until` text,
	`definition_json` text NOT NULL,
	`published_at` integer,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_policy_version" CHECK("hr_payroll_policy"."revision">0 and "hr_payroll_policy"."version">0),
	CONSTRAINT "hr_payroll_policy_status" CHECK(("hr_payroll_policy"."status"='draft' and "hr_payroll_policy"."published_at" is null) or ("hr_payroll_policy"."status"='published' and "hr_payroll_policy"."published_at" is not null)),
	CONSTRAINT "hr_payroll_policy_dates" CHECK(length("hr_payroll_policy"."effective_from")=10 and "hr_payroll_policy"."effective_from">='2000-01-01' and "hr_payroll_policy"."effective_from"<='2199-12-31' and date("hr_payroll_policy"."effective_from",'+0 days') is not null and date("hr_payroll_policy"."effective_from",'+0 days')="hr_payroll_policy"."effective_from" and ("hr_payroll_policy"."effective_until" is null or (length("hr_payroll_policy"."effective_until")=10 and date("hr_payroll_policy"."effective_until",'+0 days') is not null and date("hr_payroll_policy"."effective_until",'+0 days')="hr_payroll_policy"."effective_until" and "hr_payroll_policy"."effective_until">="hr_payroll_policy"."effective_from" and "hr_payroll_policy"."effective_until"<='2199-12-31'))),
	CONSTRAINT "hr_payroll_policy_json" CHECK(json_valid("hr_payroll_policy"."definition_json"))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_policy_person_revision` ON `hr_payroll_policy` (`company_id`,`person_id`,`revision`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_policy_key_revision` ON `hr_payroll_policy` (`company_id`,`policy_key`,`revision`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_policy_selection` ON `hr_payroll_policy` (`company_id`,`person_id`,`status`,`effective_from`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_publication` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`payroll_id` text NOT NULL,
	`calculation_id` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`content_version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'published' NOT NULL,
	`published_at` integer NOT NULL,
	`published_by` text NOT NULL,
	`withdrawn_at` integer,
	`withdrawn_by` text,
	`withdrawal_reason` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`calculation_id`) REFERENCES `hr_payroll_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_publication_versions" CHECK("hr_payroll_publication"."version">0 and "hr_payroll_publication"."revision">0 and "hr_payroll_publication"."content_version">0),
	CONSTRAINT "hr_payroll_publication_state" CHECK(("hr_payroll_publication"."status"='published' and "hr_payroll_publication"."withdrawn_at" is null and "hr_payroll_publication"."withdrawn_by" is null and "hr_payroll_publication"."withdrawal_reason" is null) or ("hr_payroll_publication"."status"='withdrawn' and "hr_payroll_publication"."withdrawn_at" is not null and "hr_payroll_publication"."withdrawn_by" is not null and "hr_payroll_publication"."withdrawal_reason" is not null and length(trim("hr_payroll_publication"."withdrawal_reason"))>0))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_publication_revision` ON `hr_payroll_publication` (`company_id`,`payroll_id`,`revision`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_publication_active` ON `hr_payroll_publication` (`company_id`,`payroll_id`) WHERE "hr_payroll_publication"."status"='published';
--> statement-breakpoint
CREATE INDEX `hr_payroll_publication_person` ON `hr_payroll_publication` (`company_id`,`person_id`,`published_at`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_source_claim` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`payroll_id` text NOT NULL,
	`calculation_id` text NOT NULL,
	`component_key` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`source_version` integer,
	`actual_date` text NOT NULL,
	`group_key` text,
	`whole_allocation_fingerprint` text,
	`snapshot_json` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`released_at` integer,
	`released_by` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`calculation_id`) REFERENCES `hr_payroll_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_claim_state" CHECK(("hr_payroll_source_claim"."status"='active' and "hr_payroll_source_claim"."released_at" is null and "hr_payroll_source_claim"."released_by" is null) or ("hr_payroll_source_claim"."status"='released' and "hr_payroll_source_claim"."released_at" is not null and "hr_payroll_source_claim"."released_by" is not null)),
	CONSTRAINT "hr_payroll_claim_group_complete" CHECK(("hr_payroll_source_claim"."group_key" is null and "hr_payroll_source_claim"."whole_allocation_fingerprint" is null) or ("hr_payroll_source_claim"."group_key" is not null and "hr_payroll_source_claim"."whole_allocation_fingerprint" is not null and length("hr_payroll_source_claim"."whole_allocation_fingerprint")=64)),
	CONSTRAINT "hr_payroll_claim_date" CHECK(length("hr_payroll_source_claim"."actual_date")=10 and date("hr_payroll_source_claim"."actual_date",'+0 days') is not null and date("hr_payroll_source_claim"."actual_date",'+0 days')="hr_payroll_source_claim"."actual_date"),
	CONSTRAINT "hr_payroll_claim_json" CHECK(json_valid("hr_payroll_source_claim"."snapshot_json"))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_claim_active` ON `hr_payroll_source_claim` (`company_id`,`person_id`,`component_key`) WHERE "hr_payroll_source_claim"."status"='active';
--> statement-breakpoint
CREATE INDEX `hr_payroll_claim_group` ON `hr_payroll_source_claim` (`company_id`,`person_id`,`group_key`,`status`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_claim_source` ON `hr_payroll_source_claim` (`company_id`,`source_kind`,`source_id`,`status`);
--> statement-breakpoint
ALTER TABLE `hr_payroll` ADD COLUMN `mode` text NOT NULL DEFAULT 'legacy_manual' CONSTRAINT `hr_payroll_mode` CHECK(mode in ('legacy_manual','source'));
--> statement-breakpoint
ALTER TABLE `hr_payroll` ADD COLUMN `current_calculation_id` text REFERENCES `hr_payroll_calculation`(`id`);
--> statement-breakpoint
ALTER TABLE `hr_payroll` ADD COLUMN `period_control_id` text REFERENCES `hr_payroll_period`(`id`);
--> statement-breakpoint
ALTER TABLE `hr_payroll` ADD COLUMN `replaces_payroll_id` text;
