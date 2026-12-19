-- Explicit time classification only; payroll calculations are unaffected.
CREATE UNIQUE INDEX `hr_time_company_id` ON `hr_timesheet` (`company_id`,`id`);
--> statement-breakpoint
CREATE TABLE `hr_project_time_allocation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`timesheet_id` text NOT NULL,
	`timesheet_version` integer NOT NULL,
	`revision` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`source_json` text NOT NULL,
	`allocations_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`,`timesheet_id`) REFERENCES `hr_timesheet`(`company_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_project_time_state" CHECK("hr_project_time_allocation"."status" in ('active','superseded') and "hr_project_time_allocation"."revision">0 and "hr_project_time_allocation"."timesheet_version">0),
	CONSTRAINT "hr_project_time_json" CHECK(json_valid("hr_project_time_allocation"."source_json") and json_type("hr_project_time_allocation"."source_json")='object' and json_valid("hr_project_time_allocation"."allocations_json") and json_type("hr_project_time_allocation"."allocations_json")='array')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_time_active` ON `hr_project_time_allocation` (`company_id`,`timesheet_id`) WHERE "hr_project_time_allocation"."status"='active';
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_time_revision` ON `hr_project_time_allocation` (`company_id`,`timesheet_id`,`revision`);
--> statement-breakpoint
CREATE INDEX `hr_project_time_source` ON `hr_project_time_allocation` (`company_id`,`timesheet_id`,`timesheet_version`);
--> statement-breakpoint
CREATE TRIGGER hr_project_time_no_delete BEFORE DELETE ON hr_project_time_allocation BEGIN SELECT RAISE(ABORT,'project time allocations cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_time_no_replace BEFORE INSERT ON hr_project_time_allocation WHEN EXISTS(SELECT 1 FROM hr_project_time_allocation WHERE id=NEW.id OR (company_id=NEW.company_id AND timesheet_id=NEW.timesheet_id AND revision=NEW.revision) OR (NEW.status='active' AND company_id=NEW.company_id AND timesheet_id=NEW.timesheet_id AND status='active')) BEGIN SELECT RAISE(ABORT,'project time allocation already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_time_immutable BEFORE UPDATE ON hr_project_time_allocation WHEN OLD.status<>'active' OR NEW.status<>'superseded' OR NEW.id<>OLD.id OR NEW.company_id<>OLD.company_id OR NEW.timesheet_id<>OLD.timesheet_id OR NEW.timesheet_version<>OLD.timesheet_version OR NEW.revision<>OLD.revision OR NEW.source_json<>OLD.source_json OR NEW.allocations_json<>OLD.allocations_json OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at BEGIN SELECT RAISE(ABORT,'project time allocation is immutable'); END;
