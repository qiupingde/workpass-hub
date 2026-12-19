CREATE TABLE `hr_claim_payroll_cash_event` (
 `id` text PRIMARY KEY NOT NULL,
 `company_id` text NOT NULL,
 `request_id` text NOT NULL,
 `allocation_id` text NOT NULL,
 `payroll_id` text NOT NULL,
 `payment_id` text NOT NULL,
 `cash_entry_id` text NOT NULL,
 `kind` text NOT NULL,
 `amount_cents` integer NOT NULL,
 `actor_id` text NOT NULL,
 `reason` text NOT NULL,
 `created_at` integer NOT NULL,
 CONSTRAINT `hr_claim_payroll_cash_event_amount` CHECK (`amount_cents` > 0),
 CONSTRAINT `hr_claim_payroll_cash_event_kind` CHECK (`kind` IN ('pay','reverse'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_payroll_cash_event_once` ON `hr_claim_payroll_cash_event` (`company_id`,`allocation_id`,`payment_id`,`kind`);
--> statement-breakpoint
CREATE INDEX `hr_claim_payroll_cash_event_request` ON `hr_claim_payroll_cash_event` (`company_id`,`request_id`);
