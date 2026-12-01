-- Phase 6: DB hardening (additive only; no Excel schema or business rule changes).

-- Guard/default requesting entity seed.
-- 002 depended on a user named 'admin', which may not exist when migrations run
-- (bootstrap uses ADMIN_BOOTSTRAP_USERNAME). Seed from any existing user and
-- never create a duplicate guard/default entity.
INSERT INTO requesting_entities (name, is_active, is_default, created_by_user_id, updated_by_user_id)
SELECT 'ورشة الموقع', TRUE, TRUE, u.id, u.id
FROM (
  SELECT id FROM users
  ORDER BY created_at ASC, id ASC
  LIMIT 1
) u
WHERE NOT EXISTS (
  SELECT 1
  FROM requesting_entities re
  WHERE re.name = 'ورشة الموقع'
     OR re.is_default = TRUE
);

-- Keep import history when a device is deleted.
-- Recreate the FK with ON DELETE SET NULL only when it is missing or has a
-- different delete rule; leave an already-correct constraint untouched.
DO $$
DECLARE
  fk_name TEXT;
  fk_delete_rule TEXT;
BEGIN
  SELECT c.conname, c.confdeltype::text
    INTO fk_name, fk_delete_rule
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'import_operations'::regclass
      AND c.confrelid = 'devices'::regclass
      AND c.contype = 'f'
      AND a.attname = 'device_id'
    LIMIT 1;

  IF fk_name IS NOT NULL AND fk_delete_rule <> 'n' THEN
    EXECUTE format('ALTER TABLE import_operations DROP CONSTRAINT %I', fk_name);
  END IF;

  IF fk_name IS NULL OR fk_delete_rule <> 'n' THEN
    ALTER TABLE import_operations
      ADD CONSTRAINT import_operations_device_id_fkey
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Permit list: soft-delete filter and ORDER BY permit_date DESC, created_at DESC.
CREATE INDEX IF NOT EXISTS idx_permits_list_order
  ON disbursement_permits (permit_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_permits_project_list_order
  ON disbursement_permits (project_id, permit_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_permits_sector_list_order
  ON disbursement_permits (sector_id, permit_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_permits_entity_list_order
  ON disbursement_permits (requesting_entity_id, permit_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

-- Audit list: entity filters plus created_at ordering.
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created_at
  ON audit_logs (entity_type, entity_id, created_at DESC);

-- Import history list: ORDER BY created_at DESC.
CREATE INDEX IF NOT EXISTS idx_import_operations_created_at
  ON import_operations (created_at DESC);

-- Reference data lists: active, non-deleted rows ordered by name.
CREATE INDEX IF NOT EXISTS idx_projects_active_name_live
  ON projects (name) WHERE is_active = TRUE AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_sectors_active_name_live
  ON sectors (name) WHERE is_active = TRUE AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_units_active_name_live
  ON units (name) WHERE is_active = TRUE AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_requesting_entities_active_default_name
  ON requesting_entities (is_default DESC, name)
  WHERE is_active = TRUE AND deleted_at IS NULL;
