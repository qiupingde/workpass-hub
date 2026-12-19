-- Preserve all historical beneficiary IDs and make every existing record the primary account.
ALTER TABLE hr_bank_beneficiary ADD COLUMN slot INTEGER NOT NULL DEFAULT 1 CHECK (slot IN (1,2));
--> statement-breakpoint
DROP INDEX hr_bank_beneficiary_person;
--> statement-breakpoint
CREATE UNIQUE INDEX hr_bank_beneficiary_person_slot ON hr_bank_beneficiary(company_id,person_id,slot);
