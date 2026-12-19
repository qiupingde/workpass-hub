-- Presentation preference only; existing published payroll amounts are unchanged.
ALTER TABLE hr_person ADD COLUMN payslip_locale TEXT NOT NULL DEFAULT 'auto'
  CONSTRAINT hr_person_payslip_locale CHECK (payslip_locale IN ('auto','en','zh','bn','ms','th','hi','my','ta'));
