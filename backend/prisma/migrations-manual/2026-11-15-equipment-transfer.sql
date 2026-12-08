-- ============================================================================
-- EFMS — Equipment Transfer (PostgreSQL) — MANUAL MIGRATION
-- Target : Wasmer PostgreSQL (schemas: core, ops, log)
-- Model  : prisma/schema.prisma -> model EquipmentTransfer @@schema("ops")
-- Purpose: ops."EquipmentTransfer" is the single source of truth for every
--          equipment transfer executed by ROOT approval (Phase 3.7:
--          immediate execution — no cron, no deferred completion).
--
-- SAFE TO RE-RUN (idempotent):
--   * table + indexes use IF NOT EXISTS
--   * foreign keys are added only when missing (pg_constraint check), so a
--     partially-applied previous attempt is repaired, not duplicated
--   * it never drops, truncates, rewrites or deletes anything
--
-- Apply : psql "$DATABASE_URL" -f 2026-11-15-equipment-transfer.sql
-- ============================================================================

-- 0) Preconditions — fail fast on the wrong database.
DO $$
BEGIN
  IF to_regclass('core."Equipment"') IS NULL THEN
    RAISE EXCEPTION 'core."Equipment" is missing — this does not look like the EFMS database';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'ops') THEN
    RAISE EXCEPTION 'schema "ops" is missing — this does not look like the EFMS database';
  END IF;
END $$;

BEGIN;

-- 1) Table — columns exactly as the Prisma model (17 fields).
CREATE TABLE IF NOT EXISTS ops."EquipmentTransfer" (
    "id"              SERIAL       NOT NULL,
    "equipmentId"     INTEGER      NOT NULL,
    "fromProjectId"   INTEGER,
    "fromSectorId"    INTEGER,
    "toProjectId"     INTEGER,
    "toSectorId"      INTEGER,
    "effectiveDate"   DATE,
    "transferDate"    DATE         NOT NULL,
    "reason"          TEXT,
    "notes"           TEXT,
    "status"          TEXT         NOT NULL DEFAULT 'PENDING',
    "submittedById"   INTEGER      NOT NULL,
    "reviewedById"    INTEGER,
    "reviewedAt"      TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EquipmentTransfer_pkey" PRIMARY KEY ("id")
);

-- 2) Foreign keys — onDelete semantics mirror the Prisma model:
--    equipment Cascade | projects/sectors SetNull | submittedBy Restrict | reviewedBy SetNull
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_equipmentId_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_equipmentId_fkey"
      FOREIGN KEY ("equipmentId") REFERENCES core."Equipment"("id") ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_fromProjectId_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_fromProjectId_fkey"
      FOREIGN KEY ("fromProjectId") REFERENCES core."Project"("id") ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_fromSectorId_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_fromSectorId_fkey"
      FOREIGN KEY ("fromSectorId") REFERENCES core."Sector"("id") ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_toProjectId_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_toProjectId_fkey"
      FOREIGN KEY ("toProjectId") REFERENCES core."Project"("id") ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_toSectorId_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_toSectorId_fkey"
      FOREIGN KEY ("toSectorId") REFERENCES core."Sector"("id") ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_submittedById_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES core."User"("id") ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'EquipmentTransfer_reviewedById_fkey') THEN
    ALTER TABLE ops."EquipmentTransfer" ADD CONSTRAINT "EquipmentTransfer_reviewedById_fkey"
      FOREIGN KEY ("reviewedById") REFERENCES core."User"("id") ON DELETE SET NULL;
  END IF;
END $$;

-- 3) Query indexes used by the transfer service.
CREATE INDEX IF NOT EXISTS "EquipmentTransfer_status_idx"
  ON ops."EquipmentTransfer" ("status");
CREATE INDEX IF NOT EXISTS "EquipmentTransfer_equipmentId_idx"
  ON ops."EquipmentTransfer" ("equipmentId");
CREATE INDEX IF NOT EXISTS "EquipmentTransfer_effectiveDate_idx"
  ON ops."EquipmentTransfer" ("effectiveDate");

-- 4) At most ONE pending request per equipment (application also checks this).
CREATE UNIQUE INDEX IF NOT EXISTS "EquipmentTransfer_one_pending_per_equipment"
  ON ops."EquipmentTransfer" ("equipmentId") WHERE "status" = 'PENDING';

COMMIT;

-- ============================================================================
-- 5) VERIFICATION (read-only — run after the migration)
-- ============================================================================

-- Must return: ops."EquipmentTransfer"  (NULL = migration did NOT apply)
SELECT to_regclass('ops."EquipmentTransfer"') AS table_regclass;

-- Must return exactly 17 rows
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'ops' AND table_name = 'EquipmentTransfer'
ORDER BY ordinal_position;

-- Must return 7 foreign keys
SELECT conname
FROM pg_constraint
WHERE conrelid = 'ops."EquipmentTransfer"'::regclass AND contype = 'f'
ORDER BY conname;

-- Must return 5 indexes (pkey + status + equipmentId + effectiveDate + partial unique)
SELECT indexname
FROM pg_indexes
WHERE schemaname = 'ops' AND tablename = 'EquipmentTransfer'
ORDER BY indexname;

-- ============================================================================
-- EMERGENCY ROLLBACK — only before the first real transfer exists.
-- It DELETES the transfer history table. Never run it on live data.
--   BEGIN; DROP TABLE IF EXISTS ops."EquipmentTransfer"; COMMIT;
-- ============================================================================
