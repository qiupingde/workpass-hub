ALTER TABLE `hr_task` ADD `onboarding_draft_id` text;
--> statement-breakpoint
ALTER TABLE `hr_task` ADD `onboarding_profile_field` text;
--> statement-breakpoint
ALTER TABLE `hr_onboarding_draft` ADD `profile_guard_version` integer NOT NULL DEFAULT 0;
