-- Optional region within the employee's country; existing profiles stay blank.
ALTER TABLE hr_person ADD COLUMN home_region TEXT NOT NULL DEFAULT '';
