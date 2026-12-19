-- Explicit HR classification; no payroll amounts are changed.
CREATE TABLE `hr_project_salary_allocation` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL REFERENCES `hr_company`(`id`),
  `payroll_id` text NOT NULL REFERENCES `hr_payroll`(`id`),
  `calculation_id` text NOT NULL REFERENCES `hr_payroll_calculation`(`id`),
  `line_id` text NOT NULL REFERENCES `hr_payroll_calculation_line`(`id`),
  `revision` integer NOT NULL,
  `status` text DEFAULT 'active' NOT NULL,
  `source_json` text NOT NULL,
  `allocations_json` text NOT NULL,
  `created_by` text NOT NULL,
  `created_at` integer NOT NULL,
  CONSTRAINT "hr_project_salary_state" CHECK("hr_project_salary_allocation"."status" in ('active','superseded') and "hr_project_salary_allocation"."revision">0),
  CONSTRAINT "hr_project_salary_json" CHECK(json_valid("hr_project_salary_allocation"."source_json") and json_type("hr_project_salary_allocation"."source_json")='object' and json_valid("hr_project_salary_allocation"."allocations_json") and json_type("hr_project_salary_allocation"."allocations_json")='array')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_salary_revision` ON `hr_project_salary_allocation` (`company_id`,`line_id`,`revision`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_project_salary_active` ON `hr_project_salary_allocation` (`company_id`,`line_id`) WHERE "hr_project_salary_allocation"."status"='active';
--> statement-breakpoint
CREATE INDEX `hr_project_salary_payroll` ON `hr_project_salary_allocation` (`company_id`,`payroll_id`,`calculation_id`);
--> statement-breakpoint
CREATE TRIGGER hr_project_salary_parent BEFORE INSERT ON hr_project_salary_allocation WHEN NOT EXISTS(SELECT 1 FROM hr_payroll p JOIN hr_payroll_calculation c ON c.id=NEW.calculation_id AND c.company_id=NEW.company_id AND c.payroll_id=p.id JOIN hr_payroll_calculation_line l ON l.id=NEW.line_id AND l.company_id=NEW.company_id AND l.calculation_id=c.id WHERE p.id=NEW.payroll_id AND p.company_id=NEW.company_id AND l.category='monthly_salary' AND l.type='earning') BEGIN SELECT RAISE(ABORT,'invalid fixed salary source'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_salary_no_delete BEFORE DELETE ON hr_project_salary_allocation BEGIN SELECT RAISE(ABORT,'salary allocations cannot be deleted'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_salary_no_replace BEFORE INSERT ON hr_project_salary_allocation WHEN EXISTS(SELECT 1 FROM hr_project_salary_allocation WHERE id=NEW.id OR (company_id=NEW.company_id AND line_id=NEW.line_id AND revision=NEW.revision) OR (NEW.status='active' AND company_id=NEW.company_id AND line_id=NEW.line_id AND status='active')) BEGIN SELECT RAISE(ABORT,'salary allocation already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_salary_immutable BEFORE UPDATE ON hr_project_salary_allocation WHEN OLD.status<>'active' OR NEW.status<>'superseded' OR NEW.id<>OLD.id OR NEW.company_id<>OLD.company_id OR NEW.payroll_id<>OLD.payroll_id OR NEW.calculation_id<>OLD.calculation_id OR NEW.line_id<>OLD.line_id OR NEW.revision<>OLD.revision OR NEW.source_json<>OLD.source_json OR NEW.allocations_json<>OLD.allocations_json OR NEW.created_by<>OLD.created_by OR NEW.created_at<>OLD.created_at BEGIN SELECT RAISE(ABORT,'salary allocation is immutable'); END;
