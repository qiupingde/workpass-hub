-- Additive storage only. No reminder suppression or API is enabled by this migration.
CREATE TABLE `hr_expiry_snooze` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL,
  `user_id` text NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  `person_id` text NOT NULL,
  `source_type` text NOT NULL,
  `source_id` text NOT NULL,
  `deadline_kind` text NOT NULL,
  `due_on` text NOT NULL,
  `until_at` integer NOT NULL,
  `cleared_at` integer,
  `reason` text NOT NULL,
  CONSTRAINT "hr_expiry_snooze_valid" CHECK("hr_expiry_snooze"."source_type" in ('person','application','record','document') and "hr_expiry_snooze"."version">0 and "hr_expiry_snooze"."until_at">0 and length(trim("hr_expiry_snooze"."reason")) between 1 and 1000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_expiry_snooze_identity` ON `hr_expiry_snooze` (`company_id`,`user_id`,`person_id`,`source_type`,`source_id`,`deadline_kind`,`due_on`);
--> statement-breakpoint
CREATE INDEX `hr_expiry_snooze_owner` ON `hr_expiry_snooze` (`company_id`,`user_id`,`until_at`);
