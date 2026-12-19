ALTER TABLE `hr_onboarding_draft` ADD `policy_json` text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
CREATE TABLE `hr_onboarding_policy` (
  `company_id` text PRIMARY KEY NOT NULL,
  `version` integer NOT NULL,
  `rules_json` text NOT NULL,
  `updated_by` text NOT NULL,
  `updated_at` integer NOT NULL
);
