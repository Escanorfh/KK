-- ============================================================
-- SARF - Wasmer single-upload fresh install
-- ============================================================
-- Upload this file ONCE to a NEW EMPTY PostgreSQL database.
-- It contains the full schema (migrations 001-007) and records
-- their filenames in schema_migrations so the app migration runner
-- will skip them.
--
-- DO NOT run on a database that has already been migrated.
-- After running: execute database/production-handover/verification.sql
-- and confirm every row is PASS.
--
-- Admin bootstrap is NOT included here (no passwords in SQL).
-- After migrations, set ADMIN_BOOTSTRAP_USERNAME/PASSWORD in the
-- API environment and run: npm run db:bootstrap-admin -w @disbursement/api
-- Then change the temporary password at first login.
-- ============================================================
-- SARF consolidated fresh-install schema.
-- GENERATED FROM database/migrations/*.sql in filename order; do not edit by hand.
-- This is a reference for a NEW EMPTY database. It is NOT an incremental migration.
-- Deployments that already run the migration runner must NOT execute this file.

CREATE TABLE IF NOT EXISTS schema_migrations (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- ===== 001_init_auth.sql =====
-- Phase 2: Authentication and device foundation
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_status ON users (status);

CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_uuid UUID NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  app_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices (user_id);
CREATE INDEX IF NOT EXISTS idx_devices_status ON devices (status);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_revoked_at ON sessions (revoked_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  device_id UUID NULL REFERENCES devices(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_device_id ON audit_logs (device_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at);

-- ===== 002_business_core.sql =====
-- Phase 3: Core business domain (reference data, permits, items)

-- Reference data
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  updated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_active_name ON projects (is_active, name);
CREATE INDEX IF NOT EXISTS idx_projects_deleted_at ON projects (deleted_at);

CREATE TABLE IF NOT EXISTS sectors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  updated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_sectors_active_name ON sectors (is_active, name);
CREATE INDEX IF NOT EXISTS idx_sectors_deleted_at ON sectors (deleted_at);

CREATE TABLE IF NOT EXISTS requesting_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  updated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_requesting_entities_active_name ON requesting_entities (is_active, name);
CREATE INDEX IF NOT EXISTS idx_requesting_entities_default ON requesting_entities (is_default);
CREATE INDEX IF NOT EXISTS idx_requesting_entities_deleted_at ON requesting_entities (deleted_at);

CREATE TABLE IF NOT EXISTS units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  updated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_units_active_name ON units (is_active, name);
CREATE INDEX IF NOT EXISTS idx_units_deleted_at ON units (deleted_at);

-- Disbursement permits
CREATE TABLE IF NOT EXISTS disbursement_permits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  permit_number TEXT NOT NULL,
  permit_date DATE NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id),
  sector_id UUID NULL REFERENCES sectors(id),
  requesting_entity_id UUID NOT NULL REFERENCES requesting_entities(id),
  notes TEXT NULL,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  updated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_by_device_id UUID NULL REFERENCES devices(id),
  updated_by_device_id UUID NULL REFERENCES devices(id),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  deleted_at TIMESTAMPTZ NULL,
  deleted_by_user_id UUID NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- NO unique constraint on permit_number (business rule: paper permit number may repeat freely)
CREATE INDEX IF NOT EXISTS idx_permits_permit_number ON disbursement_permits (permit_number);
CREATE INDEX IF NOT EXISTS idx_permits_permit_date ON disbursement_permits (permit_date DESC);
CREATE INDEX IF NOT EXISTS idx_permits_project_id ON disbursement_permits (project_id);
CREATE INDEX IF NOT EXISTS idx_permits_sector_id ON disbursement_permits (sector_id);
CREATE INDEX IF NOT EXISTS idx_permits_requesting_entity_id ON disbursement_permits (requesting_entity_id);
CREATE INDEX IF NOT EXISTS idx_permits_created_by ON disbursement_permits (created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_permits_deleted_at ON disbursement_permits (deleted_at);
CREATE INDEX IF NOT EXISTS idx_permits_created_at ON disbursement_permits (created_at DESC);

CREATE TABLE IF NOT EXISTS disbursement_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  permit_id UUID NOT NULL REFERENCES disbursement_permits(id) ON DELETE CASCADE,
  line_number INTEGER NOT NULL CHECK (line_number >= 1),
  item_name TEXT NOT NULL,
  quantity NUMERIC(14,3) NULL,
  unit_id UUID NULL REFERENCES units(id),
  unit_text TEXT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (permit_id, line_number)
);

CREATE INDEX IF NOT EXISTS idx_items_permit_id ON disbursement_items (permit_id);
CREATE INDEX IF NOT EXISTS idx_items_unit_id ON disbursement_items (unit_id);

-- Default requesting entity (idempotent; only if not already present)
INSERT INTO requesting_entities (name, is_active, is_default, created_by_user_id, updated_by_user_id)
SELECT 'ÙˆØ±Ø´Ø© Ø§Ù„Ù…ÙˆÙ‚Ø¹', TRUE, TRUE, u.id, u.id
FROM users u
WHERE u.username = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM requesting_entities re WHERE re.name = 'ÙˆØ±Ø´Ø© Ø§Ù„Ù…ÙˆÙ‚Ø¹' AND re.deleted_at IS NULL
  )
LIMIT 1;

-- ===== 003_sync.sql =====
-- Phase 4: sync/idempotency/change tracking

CREATE SEQUENCE IF NOT EXISTS sync_change_seq AS BIGINT START 1 INCREMENT 1;

ALTER TABLE projects ADD COLUMN IF NOT EXISTS sync_seq BIGINT NOT NULL DEFAULT nextval('sync_change_seq');
ALTER TABLE sectors ADD COLUMN IF NOT EXISTS sync_seq BIGINT NOT NULL DEFAULT nextval('sync_change_seq');
ALTER TABLE requesting_entities ADD COLUMN IF NOT EXISTS sync_seq BIGINT NOT NULL DEFAULT nextval('sync_change_seq');
ALTER TABLE units ADD COLUMN IF NOT EXISTS sync_seq BIGINT NOT NULL DEFAULT nextval('sync_change_seq');
ALTER TABLE disbursement_permits ADD COLUMN IF NOT EXISTS sync_seq BIGINT NOT NULL DEFAULT nextval('sync_change_seq');

CREATE INDEX IF NOT EXISTS idx_projects_sync_seq ON projects (sync_seq);
CREATE INDEX IF NOT EXISTS idx_sectors_sync_seq ON sectors (sync_seq);
CREATE INDEX IF NOT EXISTS idx_requesting_entities_sync_seq ON requesting_entities (sync_seq);
CREATE INDEX IF NOT EXISTS idx_units_sync_seq ON units (sync_seq);
CREATE INDEX IF NOT EXISTS idx_permits_sync_seq ON disbursement_permits (sync_seq);

CREATE OR REPLACE FUNCTION bump_sync_seq() RETURNS TRIGGER AS $$
BEGIN
  NEW.sync_seq := nextval('sync_change_seq');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_projects_sync_seq ON projects;
CREATE TRIGGER trg_projects_sync_seq BEFORE UPDATE ON projects FOR EACH ROW EXECUTE FUNCTION bump_sync_seq();
DROP TRIGGER IF EXISTS trg_sectors_sync_seq ON sectors;
CREATE TRIGGER trg_sectors_sync_seq BEFORE UPDATE ON sectors FOR EACH ROW EXECUTE FUNCTION bump_sync_seq();
DROP TRIGGER IF EXISTS trg_requesting_entities_sync_seq ON requesting_entities;
CREATE TRIGGER trg_requesting_entities_sync_seq BEFORE UPDATE ON requesting_entities FOR EACH ROW EXECUTE FUNCTION bump_sync_seq();
DROP TRIGGER IF EXISTS trg_units_sync_seq ON units;
CREATE TRIGGER trg_units_sync_seq BEFORE UPDATE ON units FOR EACH ROW EXECUTE FUNCTION bump_sync_seq();
DROP TRIGGER IF EXISTS trg_permits_sync_seq ON disbursement_permits;
CREATE TRIGGER trg_permits_sync_seq BEFORE UPDATE ON disbursement_permits FOR EACH ROW EXECUTE FUNCTION bump_sync_seq();

CREATE TABLE IF NOT EXISTS sync_idempotency_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  operation_id UUID NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  operation_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'conflict', 'failed')),
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, device_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_sync_idem_user_device ON sync_idempotency_records (user_id, device_id);
CREATE INDEX IF NOT EXISTS idx_sync_idem_entity ON sync_idempotency_records (entity_type, entity_id);

CREATE TABLE IF NOT EXISTS sync_device_checkpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  last_pull_seq BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, device_id)
);

-- ===== 004_imports.sql =====
-- Phase 5: Excel import/export history

CREATE TABLE IF NOT EXISTS import_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id UUID NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id),
  device_id UUID NULL REFERENCES devices(id),
  source TEXT NOT NULL DEFAULT 'excel',
  file_name TEXT NULL,
  file_hash TEXT NULL,
  template_version TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('started','validated','committed','cancelled','failed')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  invalid_rows INTEGER NOT NULL DEFAULT 0,
  accepted_rows INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_import_operations_user_created ON import_operations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_operations_status ON import_operations (status);
CREATE INDEX IF NOT EXISTS idx_import_operations_file_hash ON import_operations (file_hash);

-- ===== 005_hardening.sql =====
-- Phase 6: DB hardening (additive only; no Excel schema or business rule changes).

-- Guard/default requesting entity seed.
-- 002 depended on a user named 'admin', which may not exist when migrations run
-- (bootstrap uses ADMIN_BOOTSTRAP_USERNAME). Seed from any existing user and
-- never create a duplicate guard/default entity.
INSERT INTO requesting_entities (name, is_active, is_default, created_by_user_id, updated_by_user_id)
SELECT 'ÙˆØ±Ø´Ø© Ø§Ù„Ù…ÙˆÙ‚Ø¹', TRUE, TRUE, u.id, u.id
FROM (
  SELECT id FROM users
  ORDER BY created_at ASC, id ASC
  LIMIT 1
) u
WHERE NOT EXISTS (
  SELECT 1
  FROM requesting_entities re
  WHERE re.name = 'ÙˆØ±Ø´Ø© Ø§Ù„Ù…ÙˆÙ‚Ø¹'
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

-- ===== 006_password_change_required.sql =====
-- Phase 7: additive first-login password-change flag.
-- Existing accounts are unaffected (DEFAULT FALSE). Only accounts created by the
-- env-driven bootstrap with a temporary password are flagged TRUE.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_change_required BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_users_password_change_required
  ON users (password_change_required) WHERE password_change_required = TRUE;

-- ===== 007_text_fields.sql =====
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

-- ===== 008_project_text.sql =====
-- Phase 8: Free-text project name on permits.
ALTER TABLE disbursement_permits
  ADD COLUMN IF NOT EXISTS project_text TEXT NULL;

ALTER TABLE disbursement_permits
  ALTER COLUMN project_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_permits_project_text
  ON disbursement_permits (project_text);

-- ===== 009_item_equipment_codes.sql =====
ALTER TABLE disbursement_items ADD COLUMN IF NOT EXISTS item_code text;
ALTER TABLE disbursement_items ADD COLUMN IF NOT EXISTS equipment_code text;

CREATE INDEX IF NOT EXISTS idx_items_item_code ON disbursement_items(item_code);
CREATE INDEX IF NOT EXISTS idx_items_equipment_code ON disbursement_items(equipment_code);

-- ===== Record incremental migration filenames so the runner will skip them =====
INSERT INTO schema_migrations (filename) VALUES
  ('001_init_auth.sql'),
  ('002_business_core.sql'),
  ('003_sync.sql'),
  ('004_imports.sql'),
  ('005_hardening.sql'),
  ('006_password_change_required.sql'),
  ('007_text_fields.sql'),
  ('008_project_text.sql'),
  ('009_item_equipment_codes.sql')
ON CONFLICT (filename) DO NOTHING;

