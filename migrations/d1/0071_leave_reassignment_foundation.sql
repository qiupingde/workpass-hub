-- Additive storage only; no reassignment endpoint is enabled.
CREATE TABLE `hr_leave_task_reassignment` (
  `id` text PRIMARY KEY NOT NULL,
  `company_id` text NOT NULL REFERENCES `hr_company`(`id`),
  `request_id` text NOT NULL REFERENCES `hr_leave_request`(`id`),
  `step_index` integer NOT NULL,
  `from_task_id` text NOT NULL REFERENCES `hr_leave_approval_task`(`id`),
  `to_task_id` text NOT NULL REFERENCES `hr_leave_approval_task`(`id`),
  `actor_id` text NOT NULL,
  `reason` text NOT NULL,
  `request_version` integer NOT NULL,
  `request_key` text NOT NULL,
  `created_at` integer NOT NULL,
  CONSTRAINT `hr_leave_reassignment_valid` CHECK (`from_task_id` <> `to_task_id` and `step_index` between 0 and 4 and `request_version` > 0 and length(trim(`reason`)) between 1 and 1000 and length(`request_key`) between 8 and 120 and `created_at` > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_reassignment_from` ON `hr_leave_task_reassignment` (`from_task_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_reassignment_to` ON `hr_leave_task_reassignment` (`to_task_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_reassignment_version` ON `hr_leave_task_reassignment` (`company_id`, `request_id`, `request_version`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_reassignment_key` ON `hr_leave_task_reassignment` (`company_id`, `actor_id`, `request_key`);
--> statement-breakpoint
CREATE INDEX `hr_leave_reassignment_request` ON `hr_leave_task_reassignment` (`company_id`, `request_id`, `step_index`);
