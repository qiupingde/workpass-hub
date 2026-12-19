-- Additive foundation only: no payroll or payment path uses this setting yet.
CREATE TABLE `hr_payroll_claim_setting` (
  `company_id` text PRIMARY KEY NOT NULL REFERENCES `hr_company`(`id`),
  `enabled` integer NOT NULL,
  `version` integer NOT NULL,
  `updated_at` integer NOT NULL,
  `updated_by` text NOT NULL,
  CONSTRAINT `hr_payroll_claim_setting_enabled` CHECK (`enabled` IN (0, 1)),
  CONSTRAINT `hr_payroll_claim_setting_version` CHECK (`version` > 0),
  CONSTRAINT `hr_payroll_claim_setting_updated` CHECK (`updated_at` > 0)
);
