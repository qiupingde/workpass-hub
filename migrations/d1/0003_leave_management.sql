-- Additive M1 leave configuration, immutable request snapshots and minute ledgers.
-- Existing leave rows are not rewritten or retrospectively charged.
CREATE TABLE `hr_leave_approval_task` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`step_index` integer NOT NULL,
	`user_id` text NOT NULL,
	`user_name` text NOT NULL,
	`selector_kind` text NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_task_decision" CHECK("hr_leave_approval_task"."decision" in ('pending','approved','rejected'))
);

CREATE UNIQUE INDEX `hr_leave_task_user_step` ON `hr_leave_approval_task` (`request_id`,`step_index`,`user_id`);
CREATE INDEX `hr_leave_task_user` ON `hr_leave_approval_task` (`company_id`,`user_id`,`decision`);
CREATE TABLE `hr_leave_balance` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`year` integer NOT NULL,
	`granted_minutes` integer DEFAULT 0 NOT NULL,
	`accrued_minutes` integer DEFAULT 0 NOT NULL,
	`adjusted_minutes` integer DEFAULT 0 NOT NULL,
	`reserved_minutes` integer DEFAULT 0 NOT NULL,
	`used_minutes` integer DEFAULT 0 NOT NULL,
	`accrued_through` integer DEFAULT 0 NOT NULL,
	`annual_granted` integer DEFAULT false NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_balance_nonnegative_usage" CHECK("hr_leave_balance"."reserved_minutes">=0 and "hr_leave_balance"."used_minutes">=0 and "hr_leave_balance"."granted_minutes">=0 and "hr_leave_balance"."accrued_minutes">=0)
);

CREATE UNIQUE INDEX `hr_leave_balance_person_policy_year` ON `hr_leave_balance` (`company_id`,`person_id`,`policy_key`,`year`);
CREATE TABLE `hr_leave_calendar` (
	`company_id` text PRIMARY KEY NOT NULL,
	`definition_json` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE TABLE `hr_leave_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`balance_id` text NOT NULL,
	`event_key` text NOT NULL,
	`kind` text NOT NULL,
	`minutes` integer NOT NULL,
	`reason` text NOT NULL,
	`request_id` text,
	`actor_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`balance_id`) REFERENCES `hr_leave_balance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE UNIQUE INDEX `hr_leave_ledger_event` ON `hr_leave_ledger` (`company_id`,`event_key`);
CREATE INDEX `hr_leave_ledger_balance` ON `hr_leave_ledger` (`balance_id`,`created_at`);
CREATE TABLE `hr_leave_managed_request` (
	`request_id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`policy_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`policy_name` text NOT NULL,
	`workflow_id` text,
	`balance_id` text NOT NULL,
	`current_step` integer DEFAULT 0 NOT NULL,
	`step_count` integer NOT NULL,
	`duration_minutes` integer NOT NULL,
	`unit` text NOT NULL,
	`year` integer NOT NULL,
	`snapshot_json` text NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`policy_id`) REFERENCES `hr_leave_policy`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workflow_id`) REFERENCES `hr_leave_workflow`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`balance_id`) REFERENCES `hr_leave_balance`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_managed_minutes" CHECK("hr_leave_managed_request"."duration_minutes">0)
);

CREATE INDEX `hr_leave_managed_company` ON `hr_leave_managed_request` (`company_id`);
CREATE TABLE `hr_leave_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`key` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_current` integer DEFAULT false NOT NULL,
	`definition_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`code` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_policy_status" CHECK("hr_leave_policy"."status" in ('draft','published'))
);

CREATE UNIQUE INDEX `hr_leave_policy_revision` ON `hr_leave_policy` (`company_id`,`key`,`revision`);
CREATE UNIQUE INDEX `hr_leave_policy_current` ON `hr_leave_policy` (`company_id`,`code`) WHERE is_current = 1;
CREATE TABLE `hr_leave_segment` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`company_id` text NOT NULL,
	`date` text NOT NULL,
	`start_minute` integer NOT NULL,
	`end_minute` integer NOT NULL,
	`charge_minutes` integer NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_segment_interval" CHECK("hr_leave_segment"."start_minute">=0 and "hr_leave_segment"."end_minute"<=1440 and "hr_leave_segment"."end_minute">"hr_leave_segment"."start_minute" and "hr_leave_segment"."charge_minutes">0)
);

CREATE INDEX `hr_leave_segment_dates` ON `hr_leave_segment` (`company_id`,`date`);
CREATE UNIQUE INDEX `hr_leave_segment_request_date` ON `hr_leave_segment` (`request_id`,`date`);
CREATE TABLE `hr_leave_workflow` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`key` text NOT NULL,
	`revision` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`is_current` integer DEFAULT false NOT NULL,
	`definition_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_workflow_status" CHECK("hr_leave_workflow"."status" in ('draft','published'))
);

CREATE UNIQUE INDEX `hr_leave_workflow_revision` ON `hr_leave_workflow` (`company_id`,`key`,`revision`);
CREATE UNIQUE INDEX `hr_leave_workflow_current` ON `hr_leave_workflow` (`company_id`) WHERE is_current = 1;
