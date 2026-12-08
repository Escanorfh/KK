-- Phase 4: Inventory balance between centers (MMS <-> EFMS)

-- Centers where inventory is held
CREATE TABLE IF NOT EXISTS inventory_centers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  center_code TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  updated_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_inventory_centers_active ON inventory_centers (is_active);
CREATE INDEX IF NOT EXISTS idx_inventory_centers_code ON inventory_centers (center_code);

-- Item balance per center
CREATE TABLE IF NOT EXISTS item_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  center_id UUID NOT NULL REFERENCES inventory_centers(id) ON DELETE CASCADE,
  item_code TEXT NOT NULL,
  item_name TEXT NOT NULL,
  quantity NUMERIC(14,3) NOT NULL DEFAULT 0,
  unit_id UUID NULL REFERENCES units(id),
  unit_text TEXT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_user_id UUID NULL REFERENCES users(id),
  UNIQUE (center_id, item_code)
);

CREATE INDEX IF NOT EXISTS idx_item_balances_center ON item_balances (center_id);
CREATE INDEX IF NOT EXISTS idx_item_balances_item_code ON item_balances (item_code);

-- Default centers: MMS (main) and EFMS (project)
INSERT INTO inventory_centers (name, center_code, is_active, created_by_user_id, updated_by_user_id)
SELECT 'المركز الرئيسي (MMS)', 'MMS', TRUE, u.id, u.id
FROM users u
WHERE u.username = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM inventory_centers ic WHERE ic.center_code = 'MMS' AND ic.deleted_at IS NULL
  )
LIMIT 1;

INSERT INTO inventory_centers (name, center_code, is_active, created_by_user_id, updated_by_user_id)
SELECT 'مركز المشروع (EFMS)', 'EFMS', TRUE, u.id, u.id
FROM users u
WHERE u.username = 'admin'
  AND NOT EXISTS (
    SELECT 1 FROM inventory_centers ic WHERE ic.center_code = 'EFMS' AND ic.deleted_at IS NULL
  )
LIMIT 1;
