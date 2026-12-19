-- M3B2 additive revaluation, obligation and immutable valuation records.

-- Existing approved snapshots, payments, bank files and monetary allocations are retained.

CREATE TABLE `hr_payroll_adjustment` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`original_payroll_id` text NOT NULL,
	`lineage_id` text,
	`kind` text DEFAULT 'revaluation' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`posting_month` text NOT NULL,
	`scheduled_pay_on` text NOT NULL,
	`current_calculation_id` text,
	`approved_at` integer,
	`approved_by` text,
	`cancelled_at` integer,
	`cancel_reason` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`original_payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lineage_id`) REFERENCES `hr_payroll_lineage`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`current_calculation_id`) REFERENCES `hr_payroll_adjustment_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_adjustment_kind" CHECK("hr_payroll_adjustment"."kind"='revaluation'),
	CONSTRAINT "hr_payroll_adjustment_status" CHECK(("hr_payroll_adjustment"."status"='draft' and "hr_payroll_adjustment"."approved_at" is null and "hr_payroll_adjustment"."lineage_id" is null and "hr_payroll_adjustment"."cancelled_at" is null) or ("hr_payroll_adjustment"."status"='approved' and "hr_payroll_adjustment"."approved_at" is not null and "hr_payroll_adjustment"."approved_by" is not null and "hr_payroll_adjustment"."lineage_id" is not null and "hr_payroll_adjustment"."cancelled_at" is null) or ("hr_payroll_adjustment"."status"='cancelled' and "hr_payroll_adjustment"."approved_at" is null and "hr_payroll_adjustment"."lineage_id" is null and "hr_payroll_adjustment"."cancelled_at" is not null and length("hr_payroll_adjustment"."cancel_reason")>0)),
	CONSTRAINT "hr_payroll_adjustment_dates" CHECK(length("hr_payroll_adjustment"."posting_month")=7 and "hr_payroll_adjustment"."posting_month">='2000-01' and "hr_payroll_adjustment"."posting_month"<='2199-12' and date("hr_payroll_adjustment"."posting_month"||'-01','+0 days') is not null and strftime('%Y-%m',date("hr_payroll_adjustment"."posting_month"||'-01'))="hr_payroll_adjustment"."posting_month" and length("hr_payroll_adjustment"."scheduled_pay_on")=10 and "hr_payroll_adjustment"."scheduled_pay_on">='2000-01-01' and "hr_payroll_adjustment"."scheduled_pay_on"<='2199-12-31' and date("hr_payroll_adjustment"."scheduled_pay_on",'+0 days') is not null and date("hr_payroll_adjustment"."scheduled_pay_on",'+0 days')="hr_payroll_adjustment"."scheduled_pay_on")
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_adjustment_acknowledgement` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`case_id` text NOT NULL,
	`publication_id` text NOT NULL,
	`publication_version` integer NOT NULL,
	`content_version` text NOT NULL,
	`user_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`acknowledged_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `hr_payroll_adjustment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`publication_id`) REFERENCES `hr_payroll_adjustment_publication`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_adjustment_ack_meta" CHECK("hr_payroll_adjustment_acknowledgement"."publication_version">0 and length("hr_payroll_adjustment_acknowledgement"."content_version")=64)
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_adjustment_calculation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`case_id` text NOT NULL,
	`revision` integer NOT NULL,
	`source_fingerprint` text NOT NULL,
	`intent_fingerprint` text NOT NULL,
	`input_json` text NOT NULL,
	`result_json` text NOT NULL,
	`valuation_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `hr_payroll_adjustment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_adjustment_calc_json" CHECK(json_valid("hr_payroll_adjustment_calculation"."input_json") and json_valid("hr_payroll_adjustment_calculation"."result_json") and json_valid("hr_payroll_adjustment_calculation"."valuation_json")),
	CONSTRAINT "hr_payroll_adjustment_calc_meta" CHECK("hr_payroll_adjustment_calculation"."revision">0 and length("hr_payroll_adjustment_calculation"."source_fingerprint")=64 and length("hr_payroll_adjustment_calculation"."intent_fingerprint")=64)
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_adjustment_publication` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`case_id` text NOT NULL,
	`calculation_id` text NOT NULL,
	`revision` integer NOT NULL,
	`content_version` text NOT NULL,
	`status` text DEFAULT 'published' NOT NULL,
	`published_at` integer NOT NULL,
	`withdrawn_at` integer,
	`withdrawn_by` text,
	`withdrawal_reason` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `hr_payroll_adjustment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`calculation_id`) REFERENCES `hr_payroll_adjustment_calculation`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_adjustment_pub_state" CHECK(("hr_payroll_adjustment_publication"."status"='published' and "hr_payroll_adjustment_publication"."withdrawn_at" is null) or ("hr_payroll_adjustment_publication"."status"='withdrawn' and "hr_payroll_adjustment_publication"."withdrawn_at" is not null and "hr_payroll_adjustment_publication"."withdrawn_by" is not null)),
	CONSTRAINT "hr_payroll_adjustment_pub_meta" CHECK("hr_payroll_adjustment_publication"."revision">0 and "hr_payroll_adjustment_publication"."version">0 and length("hr_payroll_adjustment_publication"."content_version")=64)
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_cash_return` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`lineage_id` text NOT NULL,
	`case_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`method` text NOT NULL,
	`reference` text NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'posted' NOT NULL,
	`reverses_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lineage_id`) REFERENCES `hr_payroll_lineage`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `hr_payroll_adjustment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_id`) REFERENCES `hr_payroll_cash_return`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_cash_return_details" CHECK(length("hr_payroll_cash_return"."occurred_on")=10 and "hr_payroll_cash_return"."occurred_on">='2000-01-01' and "hr_payroll_cash_return"."occurred_on"<='2199-12-31' and date("hr_payroll_cash_return"."occurred_on",'+0 days') is not null and date("hr_payroll_cash_return"."occurred_on",'+0 days')="hr_payroll_cash_return"."occurred_on" and "hr_payroll_cash_return"."method" in ('cash','bank_transfer','other') and length(trim("hr_payroll_cash_return"."reason")) between 1 and 2000),
	CONSTRAINT "hr_payroll_cash_return_amount" CHECK("hr_payroll_cash_return"."amount_cents">0 and "hr_payroll_cash_return"."amount_cents"<=100000000 and "hr_payroll_cash_return"."version">0),
	CONSTRAINT "hr_payroll_cash_return_kind" CHECK(("hr_payroll_cash_return"."kind"='cash_return' and "hr_payroll_cash_return"."reverses_id" is null and "hr_payroll_cash_return"."status" in ('posted','reversed')) or ("hr_payroll_cash_return"."kind"='cash_return_reversal' and "hr_payroll_cash_return"."reverses_id" is not null and "hr_payroll_cash_return"."reverses_id"<>"hr_payroll_cash_return"."id" and "hr_payroll_cash_return"."status"='posted'))
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_lineage` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`original_payroll_id` text NOT NULL,
	`original_fingerprint` text NOT NULL,
	`earned_cents` integer NOT NULL,
	`settled_advance_cents` integer NOT NULL,
	`returned_cents` integer DEFAULT 0 NOT NULL,
	`recoverable_cents` integer DEFAULT 0 NOT NULL,
	`valuations_json` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`original_payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_lineage_money" CHECK("hr_payroll_lineage"."earned_cents" between 0 and 100000000 and "hr_payroll_lineage"."settled_advance_cents" between 0 and 100000000 and "hr_payroll_lineage"."returned_cents" between 0 and 3100000000 and "hr_payroll_lineage"."recoverable_cents" between 0 and 3100000000),
	CONSTRAINT "hr_payroll_lineage_json" CHECK(json_valid("hr_payroll_lineage"."valuations_json") and json_type("hr_payroll_lineage"."valuations_json")='array'),
	CONSTRAINT "hr_payroll_lineage_version" CHECK("hr_payroll_lineage"."version">0 and length("hr_payroll_lineage"."original_fingerprint")=64)
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_obligation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`lineage_id` text NOT NULL,
	`payroll_id` text NOT NULL,
	`case_id` text,
	`sequence` integer NOT NULL,
	`balance_cents` integer NOT NULL,
	`released_cents` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lineage_id`) REFERENCES `hr_payroll_lineage`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `hr_payroll_adjustment`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_obligation_balance" CHECK("hr_payroll_obligation"."balance_cents" between 0 and 100000000 and "hr_payroll_obligation"."released_cents" between 0 and 3100000000 and "hr_payroll_obligation"."sequence">=0 and "hr_payroll_obligation"."version">0)
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_obligation_event` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`lineage_id` text NOT NULL,
	`lineage_version` integer NOT NULL,
	`kind` text NOT NULL,
	`reference_id` text NOT NULL,
	`before_json` text NOT NULL,
	`after_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lineage_id`) REFERENCES `hr_payroll_lineage`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_obligation_event_json" CHECK(json_valid("hr_payroll_obligation_event"."before_json") and json_type("hr_payroll_obligation_event"."before_json")='object' and json_valid("hr_payroll_obligation_event"."after_json") and json_type("hr_payroll_obligation_event"."after_json")='object' and "hr_payroll_obligation_event"."lineage_version">0 and length("hr_payroll_obligation_event"."reference_id") between 1 and 100 and "hr_payroll_obligation_event"."kind" in ('revaluation','payment.create','payment.reverse','bank.reserve','bank.release','bank.settle','bank.reopen','cashReturn.create','cashReturn.reverse'))
);
--> statement-breakpoint
CREATE TABLE `hr_payroll_valuation_event` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`component_id` text NOT NULL,
	`head_version` integer NOT NULL,
	`kind` text NOT NULL,
	`predecessor_id` text,
	`legacy_allocation_id` text,
	`case_id` text,
	`payroll_id` text NOT NULL,
	`signed_cents` integer NOT NULL,
	`event_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`component_id`) REFERENCES `hr_payroll_month_component`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`predecessor_id`) REFERENCES `hr_payroll_valuation_event`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`legacy_allocation_id`) REFERENCES `hr_payroll_component_allocation`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `hr_payroll_adjustment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payroll_id`) REFERENCES `hr_payroll`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_payroll_valuation_kind" CHECK("hr_payroll_valuation_event"."kind" in ('allocation','reversal','revaluation','source_month_anchor')),
	CONSTRAINT "hr_payroll_valuation_json" CHECK(json_valid("hr_payroll_valuation_event"."event_json") and "hr_payroll_valuation_event"."head_version">0 and "hr_payroll_valuation_event"."signed_cents" between -3100000000 and 3100000000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_adjustment_ack_once` ON `hr_payroll_adjustment_acknowledgement` (`company_id`,`publication_id`,`person_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_adjustment_calc_revision` ON `hr_payroll_adjustment_calculation` (`company_id`,`case_id`,`revision`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_adjustment_original` ON `hr_payroll_adjustment` (`company_id`,`original_payroll_id`,`status`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_adjustment_person` ON `hr_payroll_adjustment` (`company_id`,`person_id`,`posting_month`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_adjustment_pub_active` ON `hr_payroll_adjustment_publication` (`company_id`,`case_id`) WHERE "hr_payroll_adjustment_publication"."status"='published';
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_adjustment_pub_revision` ON `hr_payroll_adjustment_publication` (`company_id`,`case_id`,`revision`);
--> statement-breakpoint
CREATE INDEX `hr_payroll_cash_return_lineage` ON `hr_payroll_cash_return` (`company_id`,`lineage_id`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_cash_return_reversal` ON `hr_payroll_cash_return` (`company_id`,`reverses_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_lineage_original` ON `hr_payroll_lineage` (`company_id`,`original_payroll_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_obligation_event_revision` ON `hr_payroll_obligation_event` (`company_id`,`lineage_id`,`lineage_version`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_obligation_payroll` ON `hr_payroll_obligation` (`company_id`,`payroll_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_obligation_sequence` ON `hr_payroll_obligation` (`company_id`,`lineage_id`,`sequence`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_payroll_valuation_revision` ON `hr_payroll_valuation_event` (`company_id`,`component_id`,`head_version`);
--> statement-breakpoint
ALTER TABLE hr_payroll ADD COLUMN adjustment_case_id text REFERENCES hr_payroll_adjustment(id);
--> statement-breakpoint
ALTER TABLE hr_payroll_month_component ADD COLUMN last_valuation_event_id text REFERENCES hr_payroll_valuation_event(id);
