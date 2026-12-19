-- Additive: historical attempts cannot be backfilled without their photos.
ALTER TABLE hr_face_attempt ADD COLUMN canonical_image_hash TEXT;
CREATE INDEX hr_face_attempt_canonical_image
  ON hr_face_attempt(company_id, canonical_image_hash);
