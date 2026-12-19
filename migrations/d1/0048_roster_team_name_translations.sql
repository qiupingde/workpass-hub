-- Existing names remain the fallback; old rows need no backfill.
ALTER TABLE hr_schedule_team ADD COLUMN name_translations_json TEXT;
