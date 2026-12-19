-- Additive only: no row means company_all. Existing evidence and assignments stay unchanged.
CREATE TABLE `hr_attendance_site_access` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL REFERENCES `hr_company`(`id`),
  `person_id` text NOT NULL REFERENCES `hr_person`(`id`),
  `mode` text NOT NULL,
  `site_ids_json` text NOT NULL,
  `updated_by` text NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  CONSTRAINT `hr_attendance_site_access_valid` CHECK (`mode` in ('company_all','selected') and json_valid(`site_ids_json`) and json_type(`site_ids_json`)='array' and (`mode`<>'company_all' or json_array_length(`site_ids_json`)=0) and `version`>0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_attendance_site_access_person` ON `hr_attendance_site_access` (`company_id`,`person_id`);
