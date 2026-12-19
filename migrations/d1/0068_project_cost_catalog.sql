-- Additive project cost classification catalog. No payroll facts are changed.
CREATE TABLE `hr_project_cost_project` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`name_translations_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_project_cost_project_state" CHECK("hr_project_cost_project"."status" in ('active','archived') and "hr_project_cost_project"."version">0),
	CONSTRAINT "hr_project_cost_project_label" CHECK(length("hr_project_cost_project"."code") between 1 and 64 and "hr_project_cost_project"."code" not glob '*[^A-Z0-9_-]*' and length(trim("hr_project_cost_project"."name")) between 1 and 200 and json_valid("hr_project_cost_project"."name_translations_json") and json_type("hr_project_cost_project"."name_translations_json")='object')
);
--> statement-breakpoint
CREATE TABLE `hr_project_cost_group` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`name_translations_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_project_cost_group_state" CHECK("hr_project_cost_group"."status" in ('active','archived') and "hr_project_cost_group"."version">0),
	CONSTRAINT "hr_project_cost_group_label" CHECK(length("hr_project_cost_group"."code") between 1 and 64 and "hr_project_cost_group"."code" not glob '*[^A-Z0-9_-]*' and length(trim("hr_project_cost_group"."name")) between 1 and 200 and json_valid("hr_project_cost_group"."name_translations_json") and json_type("hr_project_cost_group"."name_translations_json")='object')
);
--> statement-breakpoint
CREATE TABLE `hr_project_cost_project_group` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`project_id` text NOT NULL,
	`group_id` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`,`project_id`) REFERENCES `hr_project_cost_project`(`company_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`,`group_id`) REFERENCES `hr_project_cost_group`(`company_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_project_cost_link_state" CHECK("hr_project_cost_project_group"."status" in ('active','archived') and "hr_project_cost_project_group"."version">0)
);
--> statement-breakpoint
CREATE TABLE `hr_project_cost_job` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`name_translations_json` text DEFAULT '{}' NOT NULL,
	`project_group_id` text NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`,`project_group_id`) REFERENCES `hr_project_cost_project_group`(`company_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_project_cost_job_state" CHECK("hr_project_cost_job"."status" in ('active','archived') and "hr_project_cost_job"."version">0),
	CONSTRAINT "hr_project_cost_job_label" CHECK(length("hr_project_cost_job"."code") between 1 and 64 and "hr_project_cost_job"."code" not glob '*[^A-Z0-9_-]*' and length(trim("hr_project_cost_job"."name")) between 1 and 200 and json_valid("hr_project_cost_job"."name_translations_json") and json_type("hr_project_cost_job"."name_translations_json")='object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_group_code` ON `hr_project_cost_group` (`company_id`,`code`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_group_company_id` ON `hr_project_cost_group` (`company_id`,`id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_job_code` ON `hr_project_cost_job` (`company_id`,`project_group_id`,`code`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_job_company_id` ON `hr_project_cost_job` (`company_id`,`id`);
--> statement-breakpoint
CREATE INDEX `hr_project_cost_job_link` ON `hr_project_cost_job` (`company_id`,`project_group_id`,`status`,`code`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_link_company_id` ON `hr_project_cost_project_group` (`company_id`,`id`);
--> statement-breakpoint
CREATE INDEX `hr_project_cost_link_group` ON `hr_project_cost_project_group` (`company_id`,`group_id`,`status`,`project_id`);
--> statement-breakpoint
CREATE INDEX `hr_project_cost_link_project` ON `hr_project_cost_project_group` (`company_id`,`project_id`,`status`,`group_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_link_project_group` ON `hr_project_cost_project_group` (`company_id`,`project_id`,`group_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_project_code` ON `hr_project_cost_project` (`company_id`,`code`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_cost_project_company_id` ON `hr_project_cost_project` (`company_id`,`id`);
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_identity BEFORE UPDATE OF id,company_id,code ON hr_project_cost_project
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT,'project identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_identity BEFORE UPDATE OF id,company_id,code ON hr_project_cost_group
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT,'project group identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_identity BEFORE UPDATE OF id,company_id,project_id,group_id ON hr_project_cost_project_group
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.project_id <> OLD.project_id OR NEW.group_id <> OLD.group_id
BEGIN SELECT RAISE(ABORT,'project group link identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_identity BEFORE UPDATE OF id,company_id,project_group_id,code ON hr_project_cost_job
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.project_group_id <> OLD.project_group_id OR NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT,'project job identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_no_replace BEFORE INSERT ON hr_project_cost_project
WHEN EXISTS(SELECT 1 FROM hr_project_cost_project WHERE id=NEW.id OR (company_id=NEW.company_id AND code=NEW.code))
BEGIN SELECT RAISE(ABORT,'project identity already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_no_replace BEFORE INSERT ON hr_project_cost_group
WHEN EXISTS(SELECT 1 FROM hr_project_cost_group WHERE id=NEW.id OR (company_id=NEW.company_id AND code=NEW.code))
BEGIN SELECT RAISE(ABORT,'project group identity already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_no_replace BEFORE INSERT ON hr_project_cost_project_group
WHEN EXISTS(SELECT 1 FROM hr_project_cost_project_group WHERE id=NEW.id OR (company_id=NEW.company_id AND project_id=NEW.project_id AND group_id=NEW.group_id))
BEGIN SELECT RAISE(ABORT,'project group link already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_no_replace BEFORE INSERT ON hr_project_cost_job
WHEN EXISTS(SELECT 1 FROM hr_project_cost_job WHERE id=NEW.id OR (company_id=NEW.company_id AND project_group_id=NEW.project_group_id AND code=NEW.code))
BEGIN SELECT RAISE(ABORT,'project job identity already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_no_delete BEFORE DELETE ON hr_project_cost_project
BEGIN SELECT RAISE(ABORT,'archive projects instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_no_delete BEFORE DELETE ON hr_project_cost_group
BEGIN SELECT RAISE(ABORT,'archive project groups instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_no_delete BEFORE DELETE ON hr_project_cost_project_group
BEGIN SELECT RAISE(ABORT,'archive project group links instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_no_delete BEFORE DELETE ON hr_project_cost_job
BEGIN SELECT RAISE(ABORT,'archive project jobs instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_version BEFORE UPDATE ON hr_project_cost_project
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project version must increment'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_version BEFORE UPDATE ON hr_project_cost_group
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project group version must increment'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_version BEFORE UPDATE ON hr_project_cost_project_group
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project group link version must increment'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_version BEFORE UPDATE ON hr_project_cost_job
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project job version must increment'); END;
