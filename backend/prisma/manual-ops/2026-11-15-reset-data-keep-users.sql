-- ============================================================================
-- EFMS — DESTRUCTIVE RESET: WIPE ALL DATA EXCEPT USERS
-- Target : Wasmer PostgreSQL (schemas: core, ops, log)
--
-- KEEPS : core."User"            (all login accounts: email, password, role, active)
--         AND every table itself — structure, columns, types, indexes,
--         constraints and foreign keys are NOT touched.
--         This script deletes ROWS ONLY. There is NO DROP TABLE anywhere.
-- WIPES : the rows of every other table — projects, sectors, project_sector links,
--         equipment, categories, daily logs, maintenance + parts, faults,
--         repair orders + parts + events, need requests + items,
--         oil consumptions/schedules, part schedules, meter resets,
--         equipment assignments, equipment transfers, transfer requests,
--         review requests, import logs, audit logs, user-project links.
--
-- Sequences are RESET (RESTART IDENTITY) so new rows start at id = 1.
-- Remove "RESTART IDENTITY" if you prefer sequences to continue from where
-- they stopped; table structure is unaffected either way.
--
-- ⚠ IRREVERSIBLE. Take a backup first:
--     pg_dump "$DATABASE_URL" -f efms_backup_before_reset.sql
--
-- Apply with:
--     psql "$DATABASE_URL" -f 2026-11-15-reset-data-keep-users.sql
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0) PREVIEW (read-only) — run these two queries first if you want to see
--    what will be wiped. They are safe; comment them out for the actual run.
-- ---------------------------------------------------------------------------

-- Users that will be kept:
SELECT count(*) AS users_kept FROM core."User";

-- Tables that will be truncated (everything except core."User"):
SELECT schemaname, tablename
FROM pg_tables
WHERE schemaname IN ('core', 'ops', 'log')
  AND NOT (schemaname = 'core' AND tablename = 'User')
  AND tablename NOT LIKE '\_prisma%'
ORDER BY 1, 2;

-- ---------------------------------------------------------------------------
-- 1) RESET — one atomic transaction.
--    Aborts automatically if this is not the EFMS database or if the User
--    table is empty (protects against running against the wrong DB).
-- ---------------------------------------------------------------------------
BEGIN;

DO $$
DECLARE
  tbls        text;
  user_count  bigint;
BEGIN
  -- Safety 1: the users table must exist and must actually contain users.
  IF to_regclass('core."User"') IS NULL THEN
    RAISE EXCEPTION 'Aborted: core."User" does not exist — wrong database?';
  END IF;

  SELECT count(*) INTO user_count FROM core."User";
  IF user_count = 0 THEN
    RAISE EXCEPTION 'Aborted: core."User" is empty — wrong database?';
  END IF;

  -- Build the exact truncation list: all app tables, minus users, minus
  -- Prisma's own bookkeeping table if it happens to live in these schemas.
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ' ORDER BY schemaname, tablename)
    INTO tbls
  FROM pg_tables
  WHERE schemaname IN ('core', 'ops', 'log')
    AND NOT (schemaname = 'core' AND tablename = 'User')
    AND tablename NOT LIKE '\_prisma%';

  IF tbls IS NULL OR tbls = '' THEN
    RAISE EXCEPTION 'Aborted: no tables found to reset — nothing to do';
  END IF;

  RAISE NOTICE 'Resetting % users-kept tables...', user_count;
  RAISE NOTICE 'Truncating: %', tbls;

  -- CASCADE only follows FKs pointing INTO these tables. core."User" is
  -- referenced BY them, not referencing them, so it is never truncated.
  EXECUTE 'TRUNCATE TABLE ' || tbls || ' RESTART IDENTITY CASCADE';

  RAISE NOTICE 'Done. Users kept: %. All other data wiped.', user_count;
END $$;

COMMIT;

-- ---------------------------------------------------------------------------
-- 2) VERIFY (read-only) — after the reset.
-- ---------------------------------------------------------------------------

-- Users preserved:
SELECT count(*) AS users_after FROM core."User";

-- Must be 0:
SELECT 'Equipment'          AS tbl, count(*) FROM core."Equipment"
UNION ALL SELECT 'Project',          count(*) FROM core."Project"
UNION ALL SELECT 'Sector',           count(*) FROM core."Sector"
UNION ALL SELECT 'ProjectSector',    count(*) FROM core."ProjectSector"
UNION ALL SELECT 'EquipmentCategory',count(*) FROM core."EquipmentCategory"
UNION ALL SELECT 'UserProject',      count(*) FROM core."UserProject"
UNION ALL SELECT 'DailyLog',         count(*) FROM ops."DailyLog"
UNION ALL SELECT 'Maintenance',      count(*) FROM ops."Maintenance"
UNION ALL SELECT 'Fault',            count(*) FROM ops."Fault"
UNION ALL SELECT 'RepairOrder',      count(*) FROM ops."RepairOrder"
UNION ALL SELECT 'NeedRequest',      count(*) FROM ops."NeedRequest"
UNION ALL SELECT 'EquipmentAssignment', count(*) FROM ops."EquipmentAssignment"
UNION ALL SELECT 'EquipmentTransfer',    count(*) FROM ops."EquipmentTransfer"
UNION ALL SELECT 'AuditLog',         count(*) FROM log."AuditLog"
UNION ALL SELECT 'ImportLog',        count(*) FROM log."ImportLog";

-- ---------------------------------------------------------------------------
-- NOTES
-- * If PostgreSQL rejects RESTART IDENTITY with "must be owner of sequence",
--   run the same TRUNCATE without RESTART IDENTITY (ids will continue).
-- * After the reset, the daily projects-sync cron (03:00) and any manual
--   System Managers sync may repopulate projects/equipment from the external
--   system. That is expected; stop/disable those syncs first if you want a
--   completely empty operational state.
-- * Audit history (log."AuditLog") is wiped too — this is part of "all data".
-- ============================================================================
