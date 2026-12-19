CREATE TABLE `hr_time_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`site_id` text NOT NULL,
	`date` text NOT NULL,
	`created_by` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`input_revision` integer DEFAULT 1 NOT NULL,
	`template_json` text DEFAULT 'null' NOT NULL,
	`selection_json` text NOT NULL,
	`selection_hash` text NOT NULL,
	`selected_count` integer NOT NULL,
	`preview_cursor` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`cancel_reason` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `hr_site`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_time_batch_state" CHECK("hr_time_batch"."status" in ('active','cancelled') and "hr_time_batch"."version">0 and "hr_time_batch"."input_revision">0 and "hr_time_batch"."selected_count">0 and "hr_time_batch"."selected_count"<=1000 and "hr_time_batch"."preview_cursor">=0 and "hr_time_batch"."preview_cursor"<="hr_time_batch"."selected_count"),
	CONSTRAINT "hr_time_batch_json" CHECK(json_valid("hr_time_batch"."template_json") and json_valid("hr_time_batch"."selection_json"))
);
--> statement-breakpoint
CREATE INDEX `hr_time_batch_owner` ON `hr_time_batch` (`company_id`,`created_by`,`created_at`);
--> statement-breakpoint
CREATE TABLE `hr_time_batch_item` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`batch_id` text NOT NULL,
	`person_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`planned_timesheet_id` text NOT NULL,
	`override_json` text DEFAULT '{}' NOT NULL,
	`excluded` integer DEFAULT false NOT NULL,
	`issues_json` text DEFAULT '[]' NOT NULL,
	`validation_revision` integer DEFAULT 0 NOT NULL,
	`target_timesheet_id` text,
	`target_timesheet_version` integer,
	`stage` text DEFAULT 'input' NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `hr_time_batch`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target_timesheet_id`) REFERENCES `hr_timesheet`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_time_batch_item_state" CHECK("hr_time_batch_item"."stage" in ('input','saved','submitted') and "hr_time_batch_item"."version">0 and "hr_time_batch_item"."ordinal">=0 and "hr_time_batch_item"."validation_revision">=0 and ("hr_time_batch_item"."target_timesheet_version" is null or "hr_time_batch_item"."target_timesheet_version">0)),
	CONSTRAINT "hr_time_batch_item_json" CHECK(json_valid("hr_time_batch_item"."override_json") and json_valid("hr_time_batch_item"."issues_json")),
	CONSTRAINT "hr_time_batch_item_target" CHECK("hr_time_batch_item"."excluded" in (0,1) and (("hr_time_batch_item"."stage"='input' and "hr_time_batch_item"."target_timesheet_id" is null and "hr_time_batch_item"."target_timesheet_version" is null) or ("hr_time_batch_item"."stage" in ('saved','submitted') and "hr_time_batch_item"."target_timesheet_id" is not null and "hr_time_batch_item"."target_timesheet_version" is not null and "hr_time_batch_item"."target_timesheet_id"="hr_time_batch_item"."planned_timesheet_id")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_time_batch_item_person` ON `hr_time_batch_item` (`company_id`,`batch_id`,`person_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_time_batch_item_ordinal` ON `hr_time_batch_item` (`batch_id`,`ordinal`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_time_batch_planned_time` ON `hr_time_batch_item` (`planned_timesheet_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_time_batch_target_time` ON `hr_time_batch_item` (`target_timesheet_id`);
