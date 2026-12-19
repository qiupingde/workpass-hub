-- Existing organization names remain the fallback; no data is rewritten.
-- The unshipped roster 0054 candidate must be rebased to a later number before
-- any future release; never apply it as an official 0054 migration.
ALTER TABLE hr_organization_unit ADD COLUMN name_translations_json TEXT;
