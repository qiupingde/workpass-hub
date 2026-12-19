CREATE TABLE `hr_leave_source_return` (
 `id` text PRIMARY KEY NOT NULL,
 `company_id` text NOT NULL REFERENCES `hr_company`(`id`),
 `person_id` text NOT NULL REFERENCES `hr_person`(`id`),
 `lineage_id` text NOT NULL REFERENCES `hr_payroll_lineage`(`id`),
 `posting_id` text NOT NULL REFERENCES `hr_leave_source_posting`(`id`),
 `kind` text NOT NULL,
 `amount_cents` integer NOT NULL,
 `occurred_on` text NOT NULL,
 `method` text NOT NULL,
 `reference` text NOT NULL,
 `reason` text NOT NULL,
 `status` text DEFAULT 'posted' NOT NULL,
 `reverses_id` text REFERENCES `hr_leave_source_return`(`id`),
 `version` integer DEFAULT 1 NOT NULL,
 `created_at` integer NOT NULL,
 `updated_at` integer NOT NULL,
 `created_by` text NOT NULL,
 CONSTRAINT `hr_leave_source_return_details` CHECK(length(`occurred_on`)=10 and `occurred_on`>='2000-01-01' and `occurred_on`<='2199-12-31' and date(`occurred_on`,'+0 days') is not null and date(`occurred_on`,'+0 days')=`occurred_on` and `method` in ('cash','bank_transfer','other') and length(trim(`reason`)) between 1 and 2000),
 CONSTRAINT `hr_leave_source_return_amount` CHECK(`amount_cents`>0 and `amount_cents`<=100000000 and `version`>0),
 CONSTRAINT `hr_leave_source_return_kind` CHECK((`kind`='cash_return' and `reverses_id` is null and `status` in ('posted','reversed')) or (`kind`='cash_return_reversal' and `reverses_id` is not null and `reverses_id`<>`id` and `status`='posted'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_source_return_reversal` ON `hr_leave_source_return` (`company_id`,`reverses_id`);
--> statement-breakpoint
CREATE INDEX `hr_leave_source_return_lineage` ON `hr_leave_source_return` (`company_id`,`lineage_id`,`created_at`);
