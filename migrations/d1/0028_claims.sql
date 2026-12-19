-- Additive isolated candidate. Production migration application is not authorized during freeze.
CREATE TABLE `hr_claim_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`sha256` text NOT NULL,
	`mime_type` text NOT NULL,
	`bytes` integer NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_audit` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`action` text NOT NULL,
	`version` integer NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_category` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`category` text NOT NULL,
	`policy_id` text NOT NULL,
	`version` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`quota_id` text NOT NULL,
	`action` text NOT NULL,
	`reserved_delta` integer NOT NULL,
	`spent_delta` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_operation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`operation_key` text NOT NULL,
	`fingerprint` text NOT NULL,
	`request_id` text NOT NULL,
	`result_json` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`event_key` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_payment_allocation` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`source_version` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`state` text NOT NULL,
	`evidence_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "hr_claim_payment_positive" CHECK("hr_claim_payment_allocation"."amount_cents">0),
	CONSTRAINT "hr_claim_payment_state" CHECK("hr_claim_payment_allocation"."state" IN ('reserved','paid','released'))
);
--> statement-breakpoint
CREATE TABLE `hr_claim_policy` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`category` text NOT NULL,
	`revision` integer NOT NULL,
	`definition_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_quota` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`category` text NOT NULL,
	`bucket` text NOT NULL,
	`reserved_cents` integer DEFAULT 0 NOT NULL,
	`spent_cents` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "hr_claim_quota_positive" CHECK("hr_claim_quota"."reserved_cents">=0 AND "hr_claim_quota"."spent_cents">=0)
);
--> statement-breakpoint
CREATE TABLE `hr_claim_receipt_signal` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text NOT NULL,
	`receipt_index` integer NOT NULL,
	`number_digest` text,
	`amount_date_digest` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `hr_claim_request` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`person_id` text NOT NULL,
	`applicant_user_id` text NOT NULL,
	`created_by` text NOT NULL,
	`policy_id` text NOT NULL,
	`category` text NOT NULL,
	`version` integer NOT NULL,
	`status` text NOT NULL,
	`draft_json` text NOT NULL,
	`display_snapshot_json` text,
	`amount_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`bucket_month` text NOT NULL,
	`reservation_json` text DEFAULT '[]' NOT NULL,
	`paid_cents` integer DEFAULT 0 NOT NULL,
	`allocated_cents` integer DEFAULT 0 NOT NULL,
	`predecessor_id` text,
	`reason` text DEFAULT '' NOT NULL,
	`submitted_at` integer,
	`reviewed_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "hr_claim_money" CHECK("hr_claim_request"."amount_cents">0 AND "hr_claim_request"."paid_cents">=0 AND "hr_claim_request"."allocated_cents">=0 AND "hr_claim_request"."paid_cents"+"hr_claim_request"."allocated_cents"<="hr_claim_request"."amount_cents"),
	CONSTRAINT "hr_claim_status" CHECK("hr_claim_request"."status" IN ('draft','submitted','approved','rejected','withdrawn','partially_paid','paid'))
);
--> statement-breakpoint
CREATE INDEX `hr_claim_attachment_hash` ON `hr_claim_attachment` (`company_id`,`sha256`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_audit_version` ON `hr_claim_audit` (`company_id`,`request_id`,`version`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_category_company` ON `hr_claim_category` (`company_id`,`category`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_event_once` ON `hr_claim_outbox` (`company_id`,`event_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_ledger_once` ON `hr_claim_ledger` (`company_id`,`request_id`,`quota_id`,`action`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_operation_key` ON `hr_claim_operation` (`company_id`,`actor_user_id`,`operation_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_payment_source` ON `hr_claim_payment_allocation` (`company_id`,`request_id`,`source_kind`,`source_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_policy_revision` ON `hr_claim_policy` (`company_id`,`category`,`revision`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_quota_bucket` ON `hr_claim_quota` (`company_id`,`person_id`,`category`,`bucket`);
--> statement-breakpoint
CREATE INDEX `hr_claim_receipt_amount_date` ON `hr_claim_receipt_signal` (`company_id`,`amount_date_digest`);
--> statement-breakpoint
CREATE INDEX `hr_claim_receipt_number` ON `hr_claim_receipt_signal` (`company_id`,`number_digest`);
--> statement-breakpoint
CREATE UNIQUE INDEX `hr_claim_receipt_position` ON `hr_claim_receipt_signal` (`company_id`,`request_id`,`receipt_index`);
--> statement-breakpoint
CREATE INDEX `hr_claim_request_person` ON `hr_claim_request` (`company_id`,`person_id`,`created_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_claim_attachment_storage ON hr_claim_attachment(company_id, storage_key);
--> statement-breakpoint
CREATE TABLE hr_claim_upload (id TEXT PRIMARY KEY NOT NULL, company_id TEXT NOT NULL, request_id TEXT NOT NULL, owner_user_id TEXT NOT NULL, client_upload_id TEXT NOT NULL, storage_key TEXT NOT NULL, sha256 TEXT NOT NULL, mime_type TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX hr_claim_upload_idempotency ON hr_claim_upload(company_id, owner_user_id, client_upload_id);
