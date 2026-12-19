-- Preserve existing pending sessions as legacy; new evidence-bearing sessions cannot downgrade.
ALTER TABLE hr_face_session ADD COLUMN attendance_evidence_required INTEGER NOT NULL DEFAULT 0 CHECK (attendance_evidence_required IN (0,1));
