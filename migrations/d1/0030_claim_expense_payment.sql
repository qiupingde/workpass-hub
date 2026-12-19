CREATE TABLE `hr_claim_expense_payment` (
 `id` text PRIMARY KEY NOT NULL,
 `company_id` text NOT NULL,
 `request_id` text NOT NULL,
 `allocation_id` text NOT NULL,
 `person_id` text NOT NULL,
 `amount_cents` integer NOT NULL,
 `currency` text NOT NULL,
 `paid_on` text NOT NULL,
 `method` text NOT NULL,
 `reference` text NOT NULL,
 `evidence` text NOT NULL,
 `recorded_by` text NOT NULL,
 `status` text NOT NULL,
 `voided_by` text,
 `void_reason` text,
 `version` integer DEFAULT 1 NOT NULL,
 `created_at` integer NOT NULL,
 CONSTRAINT `hr_claim_expense_amount` CHECK (`amount_cents` > 0),
 CONSTRAINT `hr_claim_expense_status` CHECK (`status` IN ('recorded','void')),
 CONSTRAINT `hr_claim_expense_method` CHECK (`method` IN ('bank_transfer','cash','other'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_expense_allocation` ON `hr_claim_expense_payment` (`company_id`,`allocation_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_expense_reference` ON `hr_claim_expense_payment` (`company_id`,`method`,`reference`);
--> statement-breakpoint
CREATE INDEX `hr_claim_expense_request` ON `hr_claim_expense_payment` (`company_id`,`request_id`);
