-- Default preserves access for existing members. Apply before deploying code that reads the column.
ALTER TABLE hr_membership ADD COLUMN self_payslip_enabled INTEGER NOT NULL DEFAULT 1 CONSTRAINT hr_membership_self_payslip_enabled CHECK (self_payslip_enabled IN (0, 1));
