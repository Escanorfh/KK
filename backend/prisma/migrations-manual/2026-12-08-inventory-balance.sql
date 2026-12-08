-- 2026-12-08-inventory-balance.sql
-- جداول المخزون: المراكز، أرصدة الأصناف، سجل الحركات

-- إنشاء مركز MMS و EFMS افتراضياً (إذا وجد مستخدم admin)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='core' AND table_name='inventory_centers') THEN
    CREATE TABLE core.inventory_centers (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      center_code TEXT NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_by_id INT NOT NULL REFERENCES core.users(id),
      updated_by_id INT NOT NULL REFERENCES core.users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      deleted_at TIMESTAMPTZ NULL
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='core' AND table_name='item_balances') THEN
    CREATE TABLE core.item_balances (
      id SERIAL PRIMARY KEY,
      center_id INT NOT NULL REFERENCES core.inventory_centers(id),
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      quantity FLOAT NOT NULL DEFAULT 0,
      unit TEXT DEFAULT 'عدد',
      last_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by_id INT NULL REFERENCES core.users(id),
      UNIQUE (center_id, item_code)
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='ops' AND table_name='inventory_movements') THEN
    CREATE TABLE ops.inventory_movements (
      id SERIAL PRIMARY KEY,
      center_id INT NOT NULL REFERENCES core.inventory_centers(id),
      item_code TEXT NOT NULL,
      item_name TEXT NOT NULL,
      change_quantity FLOAT NOT NULL,
      quantity_after FLOAT NOT NULL,
      reference_type TEXT NOT NULL,
      reference_id INT NULL,
      notes TEXT NULL,
      created_by_id INT NOT NULL REFERENCES core.users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  END IF;
END $$;

-- إضافة حقل inventoryItemId في جدول repair_parts (schema ops)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='ops' AND table_name='repair_parts' AND column_name='inventory_item_id'
  ) THEN
    ALTER TABLE ops.repair_parts ADD COLUMN inventory_item_id INT NULL;
    ALTER TABLE ops.repair_parts ADD CONSTRAINT repair_parts_inventory_item_id_fkey
      FOREIGN KEY (inventory_item_id) REFERENCES core.item_balances(id);
  END IF;
END $$;

-- إدراج مراكز افتراضية إذا وجد مستخدم admin
INSERT INTO core.inventory_centers (name, center_code, is_active, created_by_id, updated_by_id)
SELECT 'المركز الرئيسي (MMS)', 'MMS', TRUE, id, id FROM core.users WHERE email LIKE '%admin%' LIMIT 1
ON CONFLICT (center_code) DO NOTHING;

INSERT INTO core.inventory_centers (name, center_code, is_active, created_by_id, updated_by_id)
SELECT 'مركز المشروع (EFMS)', 'EFMS', TRUE, id, id FROM core.users WHERE email LIKE '%admin%' LIMIT 1
ON CONFLICT (center_code) DO NOTHING;
