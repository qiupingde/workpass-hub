-- Existing plan snapshots remain unchanged; NULL means original-name fallback.
ALTER TABLE hr_schedule_plan ADD COLUMN source_label_translations_json TEXT;
