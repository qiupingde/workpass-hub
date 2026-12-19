-- Additive C3E schema; no historical source JSON is rewritten.
CREATE TABLE `hr_holiday_component_election` (
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`occurrence_id` text NOT NULL,
	`component_key` text NOT NULL,
	`version` integer NOT NULL,
	`kind` text NOT NULL,
	`lot_id` text,
	`observance_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`company_id`, `person_id`, `occurrence_id`, `component_key`),
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`occurrence_id`) REFERENCES `hr_holiday_occurrence`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lot_id`) REFERENCES `hr_leave_entitlement_lot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`observance_id`) REFERENCES `hr_personal_holiday_observance`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_holiday_component_kind" CHECK("hr_holiday_component_election"."version">0 and length(trim("hr_holiday_component_election"."component_key"))>0 and (("hr_holiday_component_election"."kind"='lot' and "hr_holiday_component_election"."lot_id" is not null and "hr_holiday_component_election"."observance_id" is null) or ("hr_holiday_component_election"."kind"='observance' and "hr_holiday_component_election"."observance_id" is not null and "hr_holiday_component_election"."lot_id" is null)))
);
--> statement-breakpoint
CREATE TABLE `hr_holiday_occurrence` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`original_on` text NOT NULL,
	`legacy_anchor_on` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text NOT NULL,
	`first_calendar_version` integer NOT NULL,
	`last_calendar_version` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_holiday_occurrence_date" CHECK("hr_holiday_occurrence"."original_on" between '2000-01-01' and '2199-12-31' and date("hr_holiday_occurrence"."original_on",'+0 days') is "hr_holiday_occurrence"."original_on"),
	CONSTRAINT "hr_holiday_occurrence_state" CHECK("hr_holiday_occurrence"."version">0 and "hr_holiday_occurrence"."status" in ('active','retired') and "hr_holiday_occurrence"."first_calendar_version">=0 and "hr_holiday_occurrence"."last_calendar_version">="hr_holiday_occurrence"."first_calendar_version" and length("hr_holiday_occurrence"."original_on")=10 and "hr_holiday_occurrence"."original_on"="hr_holiday_occurrence"."legacy_anchor_on")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_holiday_occurrence_origin` ON `hr_holiday_occurrence` (`company_id`,`original_on`);
--> statement-breakpoint
CREATE TABLE `hr_personal_calendar_day_revision` (
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`date` text NOT NULL,
	`version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`company_id`, `person_id`, `date`),
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_personal_calendar_day_date" CHECK("hr_personal_calendar_day_revision"."date" between '2000-01-01' and '2199-12-31' and date("hr_personal_calendar_day_revision"."date",'+0 days') is "hr_personal_calendar_day_revision"."date"),
	CONSTRAINT "hr_personal_calendar_day_version" CHECK("hr_personal_calendar_day_revision"."version">0 and length("hr_personal_calendar_day_revision"."date")=10)
);
--> statement-breakpoint
CREATE TABLE `hr_personal_holiday_observance` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`occurrence_id` text NOT NULL,
	`original_on` text NOT NULL,
	`observed_on` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`replaces_id` text,
	`replaces_version` integer,
	`replaced_by_id` text,
	`occurrence_version` integer NOT NULL,
	`calendar_version` integer NOT NULL,
	`component_key` text,
	`component_rule_snapshot_json` text DEFAULT '{}' NOT NULL,
	`applicability_basis` text DEFAULT '' NOT NULL,
	`management_reason` text DEFAULT '' NOT NULL,
	`employee_note` text DEFAULT '' NOT NULL,
	`confirmed_by` text,
	`confirmed_at` integer,
	`cancelled_by` text,
	`cancelled_at` integer,
	`cancellation_reason` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`occurrence_id`) REFERENCES `hr_holiday_occurrence`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`replaces_id`) REFERENCES `hr_personal_holiday_observance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`replaced_by_id`) REFERENCES `hr_personal_holiday_observance`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_personal_holiday_dates" CHECK("hr_personal_holiday_observance"."original_on" between '2000-01-01' and '2199-12-31' and "hr_personal_holiday_observance"."observed_on" between '2000-01-01' and '2199-12-31' and date("hr_personal_holiday_observance"."original_on",'+0 days') is "hr_personal_holiday_observance"."original_on" and date("hr_personal_holiday_observance"."observed_on",'+0 days') is "hr_personal_holiday_observance"."observed_on" and (("hr_personal_holiday_observance"."replaces_id" is null and "hr_personal_holiday_observance"."replaces_version" is null) or ("hr_personal_holiday_observance"."replaces_id" is not null and "hr_personal_holiday_observance"."replaces_version" is not null and "hr_personal_holiday_observance"."replaces_version">0))),
	CONSTRAINT "hr_personal_holiday_state" CHECK("hr_personal_holiday_observance"."version">0 and "hr_personal_holiday_observance"."occurrence_version">0 and "hr_personal_holiday_observance"."calendar_version">=0 and "hr_personal_holiday_observance"."status" in ('draft','confirmed','superseded','cancelled') and length("hr_personal_holiday_observance"."original_on")=10 and length("hr_personal_holiday_observance"."observed_on")=10 and "hr_personal_holiday_observance"."original_on"<>"hr_personal_holiday_observance"."observed_on" and ("hr_personal_holiday_observance"."replaces_id" is null or "hr_personal_holiday_observance"."replaces_id"<>"hr_personal_holiday_observance"."id") and ("hr_personal_holiday_observance"."replaced_by_id" is null or "hr_personal_holiday_observance"."replaced_by_id"<>"hr_personal_holiday_observance"."id") and json_valid("hr_personal_holiday_observance"."component_rule_snapshot_json") and (("hr_personal_holiday_observance"."confirmed_at" is null and "hr_personal_holiday_observance"."confirmed_by" is null and "hr_personal_holiday_observance"."status" in ('draft','cancelled')) or ("hr_personal_holiday_observance"."confirmed_at" is not null and "hr_personal_holiday_observance"."confirmed_by" is not null and "hr_personal_holiday_observance"."status" in ('confirmed','superseded','cancelled') and length(trim("hr_personal_holiday_observance"."applicability_basis"))>0 and length(trim("hr_personal_holiday_observance"."management_reason"))>0)) and (("hr_personal_holiday_observance"."status"='cancelled' and "hr_personal_holiday_observance"."cancelled_at" is not null and "hr_personal_holiday_observance"."cancelled_by" is not null and "hr_personal_holiday_observance"."cancellation_reason" is not null and length(trim("hr_personal_holiday_observance"."cancellation_reason"))>0) or ("hr_personal_holiday_observance"."status"<>'cancelled' and "hr_personal_holiday_observance"."cancelled_at" is null and "hr_personal_holiday_observance"."cancelled_by" is null and "hr_personal_holiday_observance"."cancellation_reason" is null)) and (("hr_personal_holiday_observance"."status"='superseded' and "hr_personal_holiday_observance"."replaced_by_id" is not null) or ("hr_personal_holiday_observance"."status"<>'superseded' and "hr_personal_holiday_observance"."replaced_by_id" is null)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_personal_holiday_current_origin` ON `hr_personal_holiday_observance` (`company_id`,`person_id`,`occurrence_id`) WHERE status='confirmed';
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_personal_holiday_current_date` ON `hr_personal_holiday_observance` (`company_id`,`person_id`,`observed_on`) WHERE status='confirmed';
--> statement-breakpoint
CREATE INDEX `hr_personal_holiday_history` ON `hr_personal_holiday_observance` (`company_id`,`person_id`,`observed_on`,`created_at`,`id`);
--> statement-breakpoint
WITH dates AS (
 SELECT DISTINCT c.company_id, j.value AS original_on, c.version, c.updated_at
 FROM hr_leave_calendar c, json_each(c.definition_json, '$.holidays') j
 WHERE j.type='text' AND length(j.value)=10 AND j.value BETWEEN '2000-01-01' AND '2199-12-31'
)
INSERT INTO hr_holiday_occurrence
(id,company_id,original_on,legacy_anchor_on,version,status,first_calendar_version,last_calendar_version,created_at,updated_at)
SELECT lower(hex(randomblob(16))),company_id,original_on,original_on,1,'active',version,version,updated_at,updated_at FROM dates;
