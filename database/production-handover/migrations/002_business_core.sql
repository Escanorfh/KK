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
SELECT 'ورشة الموقع', TRUE, TRUE, u.id, u.id
FROM users u
WHERE u.username = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM requesting_entities re WHERE re.name = 'ورشة الموقع' AND re.deleted_at IS NULL
  )
LIMIT 1;
