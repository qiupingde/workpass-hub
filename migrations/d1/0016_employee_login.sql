CREATE TABLE `hr_company_login` (
 `company_id` text PRIMARY KEY NOT NULL,
 `public_code` text NOT NULL,
 `enabled` integer DEFAULT false NOT NULL,
 `version` integer DEFAULT 1 NOT NULL,
 `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_company_login_public_code_unique` ON `hr_company_login` (`public_code`);
--> statement-breakpoint
CREATE TABLE `hr_employee_login` (
 `id` text PRIMARY KEY NOT NULL,
 `company_id` text NOT NULL,
 `person_id` text NOT NULL,
 `user_id` text NOT NULL,
 `employee_number` text NOT NULL,
 `managed_account` integer DEFAULT false NOT NULL,
 `requires_password_change` integer DEFAULT false NOT NULL,
 `created_at` integer NOT NULL,
 `created_by` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_employee_login_number` ON `hr_employee_login` (`company_id`,`employee_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_employee_login_person` ON `hr_employee_login` (`company_id`,`person_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_employee_login_user` ON `hr_employee_login` (`company_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `hr_employee_login_user_lookup` ON `hr_employee_login` (`user_id`);
--> statement-breakpoint
CREATE TABLE `hr_login_throttle` (`id` text PRIMARY KEY NOT NULL, `count` integer NOT NULL, `expires_at` integer NOT NULL);
