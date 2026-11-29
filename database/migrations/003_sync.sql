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