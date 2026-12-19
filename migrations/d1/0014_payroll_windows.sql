-- M3B1 explicit regular windows; existing monthly rows and historical JSON remain unchanged.
--> statement-breakpoint
CREATE TABLE `hr_payroll_component_allocation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`component_id` text NOT NULL,
	`window_id` text NOT NULL,
	`payroll_id` text NOT NULL,
	`calculation_id` text NOT NULL,
	`line_id` text NOT NULL,
	`kind` text NOT NULL,
	`head_version` integer NOT NULL,
	`prior_active_allocation_id` text,
	`reverses_id` text,
	`amount_cents` integer NOT NULL,
	`allocation_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`component_id`) REFERENCES `hr_payroll_month_component`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`window_id`) REFERENCES `hr_payroll_window`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`calculation_id`) REFERENCES `hr_payroll_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`line_id`) REFERENCES `hr_payroll_calculation_line`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`prior_active_allocation_id`) REFERENCES `hr_payroll_component_allocation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_id`) REFERENCES `hr_payroll_component_allocation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_component_allocation_kind" CHECK(("hr_payroll_component_allocation"."kind"='allocation' and "hr_payroll_component_allocation"."reverses_id" is null) or ("hr_payroll_component_allocation"."kind"='reversal' and "hr_payroll_component_allocation"."reverses_id" is not null and "hr_payroll_component_allocation"."reverses_id"<>"hr_payroll_component_allocation"."id")),
	CONSTRAINT "hr_payroll_component_allocation_money" CHECK("hr_payroll_component_allocation"."head_version">0 and "hr_payroll_component_allocation"."amount_cents" between 0 and 100000000),
	CONSTRAINT "hr_payroll_component_allocation_json" CHECK(json_valid("hr_payroll_component_allocation"."allocation_json") and json_type("hr_payroll_component_allocation"."allocation_json")='object')
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_component_allocation_revision` ON `hr_payroll_component_allocation` (`company_id`,`component_id`,`head_version`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_component_allocation_reverse` ON `hr_payroll_component_allocation` (`company_id`,`reverses_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_component_allocation_once` ON `hr_payroll_component_allocation` (`company_id`,`payroll_id`,`component_id`,`kind`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_component_allocation_payroll` ON `hr_payroll_component_allocation` (`company_id`,`payroll_id`,`created_at`,`id`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_month_component` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`natural_month` text NOT NULL,
	`economic_key` text NOT NULL,
	`currency` text NOT NULL,
	`rounding` text NOT NULL,
	`exact_numerator` text NOT NULL,
	`exact_denominator` text NOT NULL,
	`allocated_cents` integer NOT NULL,
	`last_active_allocation_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`last_active_allocation_id`) REFERENCES `hr_payroll_component_allocation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_month_component_date" CHECK(length("hr_payroll_month_component"."natural_month")=7 and "hr_payroll_month_component"."natural_month">='2000-01' and "hr_payroll_month_component"."natural_month"<='2199-12' and date("hr_payroll_month_component"."natural_month"||'-01','+0 days') is not null and strftime('%Y-%m',date("hr_payroll_month_component"."natural_month"||'-01'))="hr_payroll_month_component"."natural_month"),
	CONSTRAINT "hr_payroll_month_component_exact" CHECK(length("hr_payroll_month_component"."exact_numerator") between 1 and 80 and "hr_payroll_month_component"."exact_numerator" not glob '*[^0-9]*' and ("hr_payroll_month_component"."exact_numerator"='0' or substr("hr_payroll_month_component"."exact_numerator",1,1)<>'0') and length("hr_payroll_month_component"."exact_denominator") between 1 and 80 and "hr_payroll_month_component"."exact_denominator" not glob '*[^0-9]*' and ("hr_payroll_month_component"."exact_denominator"<>'0' and substr("hr_payroll_month_component"."exact_denominator",1,1)<>'0')),
	CONSTRAINT "hr_payroll_month_component_money" CHECK("hr_payroll_month_component"."currency"='SGD' and "hr_payroll_month_component"."rounding" in ('half_up','down','up') and "hr_payroll_month_component"."allocated_cents" between 0 and 3100000000),
	CONSTRAINT "hr_payroll_month_component_meta" CHECK("hr_payroll_month_component"."version">0 and length("hr_payroll_month_component"."economic_key") between 1 and 200)
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_month_component_owner` ON `hr_payroll_month_component` (`company_id`,`person_id`,`natural_month`,`economic_key`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_window` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`kind` text DEFAULT 'regular' NOT NULL,
	`start_on` text NOT NULL,
	`end_on` text NOT NULL,
	`posting_month` text NOT NULL,
	`scheduled_pay_on` text NOT NULL,
	`fixed_allowance_posting` text NOT NULL,
	`timezone` text NOT NULL,
	`current_payroll_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`current_payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_window_kind" CHECK("hr_payroll_window"."kind"='regular' and "hr_payroll_window"."fixed_allowance_posting"='month_end'),
	CONSTRAINT "hr_payroll_window_dates" CHECK(length("hr_payroll_window"."start_on")=10 and "hr_payroll_window"."start_on">='2000-01-01' and "hr_payroll_window"."start_on"<='2199-12-31' and date("hr_payroll_window"."start_on",'+0 days') is not null and date("hr_payroll_window"."start_on",'+0 days')="hr_payroll_window"."start_on" and length("hr_payroll_window"."end_on")=10 and "hr_payroll_window"."end_on">='2000-01-01' and "hr_payroll_window"."end_on"<='2199-12-31' and date("hr_payroll_window"."end_on",'+0 days') is not null and date("hr_payroll_window"."end_on",'+0 days')="hr_payroll_window"."end_on" and length("hr_payroll_window"."scheduled_pay_on")=10 and "hr_payroll_window"."scheduled_pay_on">='2000-01-01' and "hr_payroll_window"."scheduled_pay_on"<='2199-12-31' and date("hr_payroll_window"."scheduled_pay_on",'+0 days') is not null and date("hr_payroll_window"."scheduled_pay_on",'+0 days')="hr_payroll_window"."scheduled_pay_on" and length("hr_payroll_window"."posting_month")=7 and "hr_payroll_window"."posting_month">='2000-01' and "hr_payroll_window"."posting_month"<='2199-12' and date("hr_payroll_window"."posting_month"||'-01','+0 days') is not null and strftime('%Y-%m',date("hr_payroll_window"."posting_month"||'-01'))="hr_payroll_window"."posting_month" and "hr_payroll_window"."end_on">="hr_payroll_window"."start_on" and julianday("hr_payroll_window"."end_on")-julianday("hr_payroll_window"."start_on") between 0 and 30),
	CONSTRAINT "hr_payroll_window_meta" CHECK("hr_payroll_window"."version">0 and length("hr_payroll_window"."timezone") between 1 and 100)
);

--> statement-breakpoint
CREATE INDEX `hr_payroll_window_coverage` ON `hr_payroll_window` (`company_id`,`person_id`,`start_on`,`end_on`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_window_posting` ON `hr_payroll_window` (`company_id`,`posting_month`,`person_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_window_current` ON `hr_payroll_window` (`company_id`,`current_payroll_id`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_window_month` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`natural_month` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_window_month_date" CHECK(length("hr_payroll_window_month"."natural_month")=7 and "hr_payroll_window_month"."natural_month">='2000-01' and "hr_payroll_window_month"."natural_month"<='2199-12' and date("hr_payroll_window_month"."natural_month"||'-01','+0 days') is not null and strftime('%Y-%m',date("hr_payroll_window_month"."natural_month"||'-01'))="hr_payroll_window_month"."natural_month"),
	CONSTRAINT "hr_payroll_window_month_version" CHECK("hr_payroll_window_month"."version">0)
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_window_month_owner` ON `hr_payroll_window_month` (`company_id`,`person_id`,`natural_month`);
--> statement-breakpoint
ALTER TABLE `hr_payroll` ADD COLUMN `window_id` text REFERENCES `hr_payroll_window`(`id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_window_active` ON `hr_payroll` (`company_id`,`window_id`) WHERE "hr_payroll"."window_id" is not null and "hr_payroll"."status"<>'void';
