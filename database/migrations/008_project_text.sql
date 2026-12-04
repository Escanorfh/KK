-- Phase 8: Free-text project name on permits.
-- Mirrors the free-text pattern used for requesting entities and sectors: the
-- project is entered as plain text on the permit, while the legacy UUID column
-- is kept nullable so older records and clients keep working.

ALTER TABLE disbursement_permits
  ADD COLUMN IF NOT EXISTS project_text TEXT NULL;

ALTER TABLE disbursement_permits
  ALTER COLUMN project_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_permits_project_text
  ON disbursement_permits (project_text);
