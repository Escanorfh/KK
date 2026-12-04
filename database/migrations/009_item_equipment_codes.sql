ALTER TABLE disbursement_items ADD COLUMN IF NOT EXISTS item_code text;
ALTER TABLE disbursement_items ADD COLUMN IF NOT EXISTS equipment_code text;

CREATE INDEX IF NOT EXISTS idx_items_item_code ON disbursement_items(item_code);
CREATE INDEX IF NOT EXISTS idx_items_equipment_code ON disbursement_items(equipment_code);