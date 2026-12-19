-- Bank payment controls: beneficiary maker-checker and item-level bank outcomes.

-- A beneficiary account change must be confirmed by a different user before it
-- can enter a payment batch. Existing rows were saved without a checker, so they
-- start unconfirmed (confirmed_at NULL) and need one confirmation after deploy.
ALTER TABLE `hr_bank_beneficiary` ADD COLUMN `changed_by` text;
-- The maker is whoever last saved the details (from the audit trail), falling
-- back to the creator; a later editor must not be able to confirm their own edit.
UPDATE `hr_bank_beneficiary` SET `changed_by` = coalesce((SELECT a.`actor_user_id` FROM `hr_audit_log` a WHERE a.`company_id` = `hr_bank_beneficiary`.`company_id` AND a.`entity_type` = 'bankExport' AND a.`action` = 'bankExport.beneficiary.save' AND a.`entity_id` = `hr_bank_beneficiary`.`id` ORDER BY a.`recorded_at` DESC, a.`id` DESC LIMIT 1), `created_by`) WHERE `changed_by` IS NULL;
ALTER TABLE `hr_bank_beneficiary` ADD COLUMN `confirmed_by` text;
ALTER TABLE `hr_bank_beneficiary` ADD COLUMN `confirmed_at` integer;

-- Why an instruction stopped being payable: a whole-batch cancellation, a bank
-- rejection of this one item, or a bank return of money already posted.
ALTER TABLE `hr_payroll_payment_item` ADD COLUMN `release_disposition` text CONSTRAINT "hr_bank_item_release_disposition" CHECK(`release_disposition` is null or `release_disposition` in ('batch_cancelled','bank_rejected','bank_returned'));
UPDATE `hr_payroll_payment_item` SET `release_disposition` = 'batch_cancelled' WHERE `status` = 'released' AND `release_disposition` IS NULL;
ALTER TABLE `hr_payroll_payment_item` ADD COLUMN `release_reason` text;
ALTER TABLE `hr_payroll_payment_item` ADD COLUMN `release_evidence` text;
ALTER TABLE `hr_payroll_payment_item` ADD COLUMN `released_at` integer;
ALTER TABLE `hr_payroll_payment_item` ADD COLUMN `released_by` text;
CREATE INDEX `hr_bank_item_bank_reference` ON `hr_payroll_payment_item` (`company_id`,`bank_reference`);
