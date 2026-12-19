-- Company-scoped bank export batches. Apply after 0001_mobile_face.sql.
-- Additive migration: existing wages, payments and FK identities remain intact.
ALTER TABLE `hr_payroll` ADD COLUMN `bank_reserved_cents` integer DEFAULT 0 NOT NULL
	CONSTRAINT "hr_payroll_bank_reserved_balance" CHECK("hr_payroll"."gross_cents" >= 0 AND "hr_payroll"."other_deductions_cents" >= 0 AND "hr_payroll"."allocated_cents" >= 0 AND "hr_payroll"."paid_cents" >= 0 AND "hr_payroll"."bank_reserved_cents" >= 0 AND "hr_payroll"."other_deductions_cents" + "hr_payroll"."allocated_cents" + "hr_payroll"."paid_cents" + "hr_payroll"."bank_reserved_cents" <= "hr_payroll"."gross_cents");
--> statement-breakpoint
CREATE TABLE `hr_bank_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`profile_key` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`is_current` integer DEFAULT true NOT NULL,
	`bank_id` text NOT NULL,
	`label` text NOT NULL,
	`debit_account_masked` text NOT NULL,
	`details_encrypted` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`company_confirmed` integer DEFAULT false NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `hr_bank_profile_company` ON `hr_bank_profile` (`company_id`,`is_current`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_bank_profile_revision` ON `hr_bank_profile` (`company_id`,`profile_key`,`revision`);
--> statement-breakpoint
CREATE TABLE `hr_bank_beneficiary` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`bank_bic` text NOT NULL,
	`account_masked` text NOT NULL,
	`details_encrypted` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_bank_beneficiary_person` ON `hr_bank_beneficiary` (`company_id`,`person_id`);
--> statement-breakpoint
CREATE TABLE `hr_payroll_payment_batch` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`bank_id` text NOT NULL,
	`status` text DEFAULT 'prepared' NOT NULL,
	`payment_date` text NOT NULL,
	`reference` text NOT NULL,
	`item_count` integer NOT NULL,
	`total_amount_cents` integer NOT NULL,
	`snapshot_encrypted` text NOT NULL,
	`submitted_reference` text,
	`submission_evidence` text,
	`submitted_at` integer,
	`submitted_by` text,
	`cancellation_reason` text,
	`cancellation_disposition` text,
	`cancellation_evidence` text,
	`cancelled_at` integer,
	`cancelled_by` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_id`) REFERENCES `hr_bank_profile`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_bank_batch_status" CHECK("hr_payroll_payment_batch"."status" in ('prepared','exported','submitted','cancelled')),
	CONSTRAINT "hr_bank_batch_total" CHECK("hr_payroll_payment_batch"."item_count" > 0 and "hr_payroll_payment_batch"."total_amount_cents" > 0)
);
--> statement-breakpoint
CREATE INDEX `hr_bank_batch_company` ON `hr_payroll_payment_batch` (`company_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE "hr_payroll_payment_item" (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`batch_id` text NOT NULL,
	`payroll_id` text NOT NULL,
	`person_id` text NOT NULL,
	`beneficiary_id` text NOT NULL,
	`employee_name` text NOT NULL,
	`bank_bic` text NOT NULL,
	`account_masked` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`status` text DEFAULT 'reserved' NOT NULL,
	`payment_id` text,
	`paid_on` text,
	`bank_reference` text,
	`result_evidence` text,
	`reconciled_at` integer,
	`reconciled_by` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `hr_payroll_payment_batch`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`beneficiary_id`) REFERENCES `hr_bank_beneficiary`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `hr_payment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_bank_item_amount" CHECK("hr_payroll_payment_item"."amount_cents" > 0),
	CONSTRAINT "hr_bank_item_status" CHECK("hr_payroll_payment_item"."status" in ('reserved','released','posted'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_bank_item_batch_payroll` ON `hr_payroll_payment_item` (`batch_id`,`payroll_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_bank_item_payment` ON `hr_payroll_payment_item` (`payment_id`);
--> statement-breakpoint
CREATE INDEX `hr_bank_item_payroll` ON `hr_payroll_payment_item` (`company_id`,`payroll_id`,`status`);
--> statement-breakpoint
CREATE TABLE `hr_bank_export_artifact` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`batch_id` text NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`format_id` text NOT NULL,
	`format_version` text NOT NULL,
	`record_count` integer NOT NULL,
	`total_amount_cents` integer NOT NULL,
	`checksum` text NOT NULL,
	`content_encrypted` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL, `file_reservation_key` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `hr_payroll_payment_batch`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_bank_artifact_batch` ON `hr_bank_export_artifact` (`batch_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_bank_artifact_file_reservation` ON `hr_bank_export_artifact` (`file_reservation_key`);
--> statement-breakpoint
