-- C3D: six actual funding entities; existing managed rows keep their balance and exact JSON.
--> statement-breakpoint
PRAGMA defer_foreign_keys=ON;
--> statement-breakpoint
CREATE TABLE `hr_leave_entitlement_account` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`unit` text NOT NULL,
	`ticks_per_unit` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`automatic_grant_start_on` text NOT NULL,
	`legacy_policy_key` text,
	`legacy_coverage_json` text DEFAULT '[]' NOT NULL,
	`closure_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_entitlement_account_state" CHECK("hr_leave_entitlement_account"."version">0 and (("hr_leave_entitlement_account"."unit"='minute' and "hr_leave_entitlement_account"."ticks_per_unit"=1) or ("hr_leave_entitlement_account"."unit"='day' and "hr_leave_entitlement_account"."ticks_per_unit"=2)) and json_valid("hr_leave_entitlement_account"."legacy_coverage_json") and (("hr_leave_entitlement_account"."legacy_policy_key" is null and "hr_leave_entitlement_account"."closure_json" is null) or ("hr_leave_entitlement_account"."legacy_policy_key" is not null and "hr_leave_entitlement_account"."closure_json" is not null and json_valid("hr_leave_entitlement_account"."closure_json"))))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_entitlement_account_policy` ON `hr_leave_entitlement_account` (`company_id`,`person_id`,`policy_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_entitlement_legacy_closed` ON `hr_leave_entitlement_account` (`company_id`,`person_id`,`legacy_policy_key`) WHERE legacy_policy_key is not null;
--> statement-breakpoint
CREATE TABLE `hr_leave_entitlement_allocation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`account_id` text NOT NULL,
	`lot_id` text NOT NULL,
	`request_id` text NOT NULL,
	`date` text NOT NULL,
	`ticks` integer NOT NULL,
	`status` text DEFAULT 'reserved' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `hr_leave_entitlement_account`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lot_id`) REFERENCES `hr_leave_entitlement_lot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_entitlement_allocation_state" CHECK("hr_leave_entitlement_allocation"."ticks">0 and "hr_leave_entitlement_allocation"."version">0 and "hr_leave_entitlement_allocation"."status" in ('reserved','used','released','reversed'))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_entitlement_allocation_source` ON `hr_leave_entitlement_allocation` (`request_id`,`date`,`lot_id`);
--> statement-breakpoint
CREATE INDEX `hr_entitlement_allocation_lot` ON `hr_leave_entitlement_allocation` (`lot_id`,`status`);
--> statement-breakpoint
CREATE TABLE `hr_leave_entitlement_cycle` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`account_id` text NOT NULL,
	`year` integer NOT NULL,
	`policy_id` text NOT NULL,
	`policy_revision` integer NOT NULL,
	`carry_rule_json` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`eligible_ticks` integer,
	`carried_ticks` integer,
	`expired_ticks` integer,
	`settled_at` integer,
	`settlement_event_key` text,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `hr_leave_entitlement_account`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_entitlement_cycle_state" CHECK("hr_leave_entitlement_cycle"."version">0 and "hr_leave_entitlement_cycle"."year" between 2000 and 2199 and "hr_leave_entitlement_cycle"."policy_revision">0 and json_valid("hr_leave_entitlement_cycle"."carry_rule_json") and (("hr_leave_entitlement_cycle"."status"='open' and "hr_leave_entitlement_cycle"."settled_at" is null and "hr_leave_entitlement_cycle"."eligible_ticks" is null and "hr_leave_entitlement_cycle"."carried_ticks" is null and "hr_leave_entitlement_cycle"."expired_ticks" is null and "hr_leave_entitlement_cycle"."settlement_event_key" is null) or ("hr_leave_entitlement_cycle"."status"='settled' and "hr_leave_entitlement_cycle"."settled_at" is not null and "hr_leave_entitlement_cycle"."settlement_event_key" is not null and "hr_leave_entitlement_cycle"."eligible_ticks" is not null and "hr_leave_entitlement_cycle"."carried_ticks" is not null and "hr_leave_entitlement_cycle"."expired_ticks" is not null and "hr_leave_entitlement_cycle"."eligible_ticks">=0 and "hr_leave_entitlement_cycle"."carried_ticks">=0 and "hr_leave_entitlement_cycle"."expired_ticks">=0 and "hr_leave_entitlement_cycle"."carried_ticks"<="hr_leave_entitlement_cycle"."eligible_ticks")))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_entitlement_cycle_year` ON `hr_leave_entitlement_cycle` (`account_id`,`year`);
--> statement-breakpoint
CREATE TABLE `hr_leave_entitlement_event` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`account_id` text NOT NULL,
	`lot_id` text,
	`event_key` text NOT NULL,
	`kind` text NOT NULL,
	`granted_delta` integer DEFAULT 0 NOT NULL,
	`reserved_delta` integer DEFAULT 0 NOT NULL,
	`used_delta` integer DEFAULT 0 NOT NULL,
	`expired_delta` integer DEFAULT 0 NOT NULL,
	`revoked_delta` integer DEFAULT 0 NOT NULL,
	`transferred_out_delta` integer DEFAULT 0 NOT NULL,
	`request_id` text,
	`related_event_id` text,
	`transfer_id` text,
	`description` text NOT NULL,
	`reason` text NOT NULL,
	`snapshot_json` text DEFAULT '{}' NOT NULL,
	`actor_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `hr_leave_entitlement_account`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`lot_id`) REFERENCES `hr_leave_entitlement_lot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`related_event_id`) REFERENCES `hr_leave_entitlement_event`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_entitlement_event_json" CHECK(json_valid("hr_leave_entitlement_event"."snapshot_json"))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_entitlement_event_key` ON `hr_leave_entitlement_event` (`company_id`,`event_key`);
--> statement-breakpoint
CREATE INDEX `hr_entitlement_event_account` ON `hr_leave_entitlement_event` (`account_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `hr_leave_entitlement_lot` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`account_id` text NOT NULL,
	`person_id` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`valid_from` text NOT NULL,
	`expires_on` text,
	`granted_ticks` integer DEFAULT 0 NOT NULL,
	`reserved_ticks` integer DEFAULT 0 NOT NULL,
	`used_ticks` integer DEFAULT 0 NOT NULL,
	`expired_ticks` integer DEFAULT 0 NOT NULL,
	`revoked_ticks` integer DEFAULT 0 NOT NULL,
	`transferred_out_ticks` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`parent_lot_id` text,
	`carry_generation` integer DEFAULT 0 NOT NULL,
	`cycle_id` text,
	`policy_id` text NOT NULL,
	`policy_revision` integer NOT NULL,
	`source_kind` text NOT NULL,
	`source_claim_key` text NOT NULL,
	`source_json` text NOT NULL,
	`policy_snapshot_json` text NOT NULL,
	`applicability_basis` text NOT NULL,
	`reason` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `hr_leave_entitlement_account`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_lot_id`) REFERENCES `hr_leave_entitlement_lot`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cycle_id`) REFERENCES `hr_leave_entitlement_cycle`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_entitlement_lot_state" CHECK("hr_leave_entitlement_lot"."version">0 and "hr_leave_entitlement_lot"."policy_revision">0 and "hr_leave_entitlement_lot"."status" in ('active','reversed') and "hr_leave_entitlement_lot"."granted_ticks">0 and "hr_leave_entitlement_lot"."granted_ticks"<=2147483647 and "hr_leave_entitlement_lot"."reserved_ticks">=0 and "hr_leave_entitlement_lot"."used_ticks">=0 and "hr_leave_entitlement_lot"."expired_ticks">=0 and "hr_leave_entitlement_lot"."revoked_ticks">=0 and "hr_leave_entitlement_lot"."transferred_out_ticks">=0 and "hr_leave_entitlement_lot"."reserved_ticks"+"hr_leave_entitlement_lot"."used_ticks"+"hr_leave_entitlement_lot"."expired_ticks"+"hr_leave_entitlement_lot"."revoked_ticks"+"hr_leave_entitlement_lot"."transferred_out_ticks"<="hr_leave_entitlement_lot"."granted_ticks" and ("hr_leave_entitlement_lot"."status"<>'reversed' or "hr_leave_entitlement_lot"."revoked_ticks"="hr_leave_entitlement_lot"."granted_ticks") and ("hr_leave_entitlement_lot"."expires_on" is null or "hr_leave_entitlement_lot"."expires_on">="hr_leave_entitlement_lot"."valid_from") and "hr_leave_entitlement_lot"."carry_generation">=0 and json_valid("hr_leave_entitlement_lot"."source_json") and json_valid("hr_leave_entitlement_lot"."policy_snapshot_json"))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_entitlement_source_claim` ON `hr_leave_entitlement_lot` (`company_id`,`person_id`,`source_claim_key`);
--> statement-breakpoint
CREATE INDEX `hr_entitlement_lot_account` ON `hr_leave_entitlement_lot` (`account_id`,`expires_on`,`valid_from`);
--> statement-breakpoint
CREATE TABLE `hr_leave_revocation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`person_id` text NOT NULL,
	`request_version` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`requested_by` text NOT NULL,
	`requested_at` integer NOT NULL,
	`reason` text NOT NULL,
	`reviewed_by` text,
	`reviewed_at` integer,
	`review_reason` text,
	`snapshot_json` text NOT NULL,
	`refund_json` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `hr_person`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_revocation_state" CHECK("hr_leave_revocation"."version">0 and "hr_leave_revocation"."request_version">0 and "hr_leave_revocation"."status" in ('pending','approved','rejected','cancelled') and json_valid("hr_leave_revocation"."snapshot_json") and ("hr_leave_revocation"."refund_json" is null or json_valid("hr_leave_revocation"."refund_json")) and ("hr_leave_revocation"."status" not in ('approved','rejected') or ("hr_leave_revocation"."reviewed_at" is not null and "hr_leave_revocation"."reviewed_by" is not null)))
);

--> statement-breakpoint
CREATE UNIQUE INDEX `hr_leave_revocation_pending` ON `hr_leave_revocation` (`request_id`) WHERE status = 'pending';
--> statement-breakpoint
CREATE INDEX `hr_leave_revocation_company` ON `hr_leave_revocation` (`company_id`,`status`,`requested_at`);
--> statement-breakpoint
ALTER TABLE `hr_leave_balance` ADD COLUMN `closed_at` integer;
--> statement-breakpoint
ALTER TABLE `hr_leave_balance` ADD COLUMN `closed_to_account_id` text REFERENCES `hr_leave_entitlement_account`(`id`);
--> statement-breakpoint
ALTER TABLE `hr_leave_balance` ADD COLUMN `closure_snapshot_json` text CONSTRAINT `hr_leave_balance_closed` CHECK((closed_at is null and closed_to_account_id is null and closure_snapshot_json is null) or (closed_at is not null and closed_to_account_id is not null and closure_snapshot_json is not null and json_valid(closure_snapshot_json)));
--> statement-breakpoint
CREATE TABLE `__new_hr_leave_managed_request` (
	`request_id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`policy_id` text NOT NULL,
	`policy_key` text NOT NULL,
	`policy_name` text NOT NULL,
	`workflow_id` text,
	`balance_id` text,
	`funding_kind` text DEFAULT 'legacy_aggregate' NOT NULL,
	`entitlement_account_id` text,
	`funding_quantity_ticks` integer,
	`funding_unit` text,
	`funding_scale` integer,
	`current_step` integer DEFAULT 0 NOT NULL,
	`step_count` integer NOT NULL,
	`duration_minutes` integer NOT NULL,
	`unit` text NOT NULL,
	`year` integer NOT NULL,
	`snapshot_json` text NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `hr_leave_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `hr_company`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`policy_id`) REFERENCES `hr_leave_policy`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workflow_id`) REFERENCES `hr_leave_workflow`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`balance_id`) REFERENCES `hr_leave_balance`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entitlement_account_id`) REFERENCES `hr_leave_entitlement_account`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "hr_leave_managed_minutes" CHECK("duration_minutes">0),
	CONSTRAINT "hr_leave_managed_funding" CHECK(("funding_kind"='legacy_aggregate' and "balance_id" is not null and "entitlement_account_id" is null and "funding_quantity_ticks" is null and "funding_unit" is null and "funding_scale" is null) or ("funding_kind"='entitlement_lots' and "balance_id" is null and "entitlement_account_id" is not null and "funding_quantity_ticks" is not null and "funding_quantity_ticks">0 and "funding_unit" is not null and "funding_scale" is not null and (("funding_unit"='minute' and "funding_scale"=1) or ("funding_unit"='day' and "funding_scale"=2))))
);

--> statement-breakpoint
INSERT INTO `__new_hr_leave_managed_request` (`request_id`,`company_id`,`policy_id`,`policy_key`,`policy_name`,`workflow_id`,`balance_id`,`current_step`,`step_count`,`duration_minutes`,`unit`,`year`,`snapshot_json`) SELECT `request_id`,`company_id`,`policy_id`,`policy_key`,`policy_name`,`workflow_id`,`balance_id`,`current_step`,`step_count`,`duration_minutes`,`unit`,`year`,`snapshot_json` FROM `hr_leave_managed_request`;
--> statement-breakpoint
DROP TABLE `hr_leave_managed_request`;
--> statement-breakpoint
ALTER TABLE `__new_hr_leave_managed_request` RENAME TO `hr_leave_managed_request`;
--> statement-breakpoint
CREATE INDEX `hr_leave_managed_company` ON `hr_leave_managed_request` (`company_id`);
