-- Phase 7: Free-text requesting entity and sector on permits.
-- Additive only: legacy UUID columns are kept for backward compatibility and
-- become nullable so new permits can store plain text without reference rows.

ALTER TABLE disbursement_permits
  ADD COLUMN IF NOT EXISTS requesting_entity_text TEXT NULL;

ALTER TABLE disbursement_permits
  ADD COLUMN IF NOT EXISTS sector_text TEXT NULL;

ALTER TABLE disbursement_permits
  ALTER COLUMN requesting_entity_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_permits_requesting_entity_text
  ON disbursement_permits (requesting_entity_text);

CREATE INDEX IF NOT EXISTS idx_permits_sector_text
  ON disbursement_permits (sector_text);
