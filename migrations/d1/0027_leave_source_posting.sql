-- Additive source-proof table. Creating the table does not enable posting.
CREATE TABLE `hr_leave_source_posting` (
 `id` text PRIMARY KEY NOT NULL,
 `company_id` text NOT NULL REFERENCES `hr_company`(`id`),
 `person_id` text NOT NULL REFERENCES `hr_person`(`id`),
 `correction_id` text NOT NULL REFERENCES `hr_leave_source_correction`(`id`),
 `request_id` text NOT NULL REFERENCES `hr_leave_request`(`id`),
 `payroll_id` text NOT NULL REFERENCES `hr_payroll`(`id`),
 `lineage_id` text NOT NULL REFERENCES `hr_payroll_lineage`(`id`),
 `original_fingerprint` text NOT NULL,
 `target_fingerprint` text NOT NULL,
 `target_atoms_json` text NOT NULL,
 `signed_delta_cents` integer NOT NULL,
 `lineage_version` integer NOT NULL,
 `before_json` text NOT NULL,
 `after_json` text NOT NULL,
 `reviewer_id` text NOT NULL,
 `approved_at` integer NOT NULL,
 CONSTRAINT `hr_leave_source_posting_proof` CHECK(length(`original_fingerprint`)=64 and length(`target_fingerprint`)=64 and json_valid(`target_atoms_json`) and json_type(`target_atoms_json`)='array' and `signed_delta_cents` between -100000000 and 100000000 and `lineage_version`=1 and json_valid(`before_json`) and json_type(`before_json`)='object' and json_valid(`after_json`) and json_type(`after_json`)='object' and length(`reviewer_id`)>0 and `approved_at`>0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_source_posting_correction` ON `hr_leave_source_posting` (`company_id`,`correction_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_source_posting_request` ON `hr_leave_source_posting` (`company_id`,`request_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_source_posting_lineage` ON `hr_leave_source_posting` (`company_id`,`lineage_id`);
