-- Existing requests used fixed policy/calendar time. Keep the only permitted
-- mode fixed until the roster source, immutable business-date snapshots and
-- downstream payroll/attendance rules are deployed together. Neither column
-- should be backfilled from a natural segment date.
ALTER TABLE hr_leave_managed_request ADD COLUMN calculation_mode TEXT NOT NULL DEFAULT 'fixed' CONSTRAINT hr_leave_managed_calculation_mode CHECK(calculation_mode='fixed');
--> statement-breakpoint
ALTER TABLE hr_leave_segment ADD COLUMN business_date TEXT CONSTRAINT hr_leave_segment_business_date_disabled CHECK(business_date IS NULL);
