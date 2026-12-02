-- SARF read-only handover verification.
-- Run against a freshly provisioned/migrated database. Every status must be PASS.
-- This script performs no writes and does not modify schema or data.

WITH
expected_tables(name) AS (
  VALUES ('users'), ('devices'), ('sessions'), ('audit_logs'),
         ('projects'), ('sectors'), ('units'), ('requesting_entities'),
         ('disbursement_permits'), ('disbursement_items'),
         ('sync_idempotency_records'), ('sync_device_checkpoints'),
         ('import_operations'), ('schema_migrations')
),
expected_indexes(name) AS (
  VALUES ('idx_users_status'), ('idx_devices_user_id'), ('idx_sessions_user_id'),
         ('idx_audit_logs_entity'), ('idx_permits_permit_number'),
         ('idx_permits_project_id'), ('idx_items_permit_id'),
         ('idx_projects_sync_seq'), ('idx_permits_sync_seq'),
         ('idx_sync_idem_user_device'), ('idx_sync_idem_entity'),
         ('idx_import_operations_user_created'), ('idx_import_operations_status'),
         ('idx_permits_list_order'), ('idx_audit_logs_entity_created_at'),
         ('idx_import_operations_created_at'), ('idx_users_password_change_required'),
         ('idx_permits_requesting_entity_text'), ('idx_permits_sector_text')
),
expected_migrations(filename) AS (
  VALUES ('001_init_auth.sql'), ('002_business_core.sql'), ('003_sync.sql'),
         ('004_imports.sql'), ('005_hardening.sql'), ('006_password_change_required.sql'),
         ('007_text_fields.sql')
),
checks(check_name, status, detail) AS (
  SELECT
    'required_tables',
    CASE WHEN (SELECT count(*) FROM expected_tables e WHERE to_regclass('public.' || e.name) IS NOT NULL) = 14
         THEN 'PASS' ELSE 'FAIL' END,
    'present=' || (SELECT count(*) FROM expected_tables e WHERE to_regclass('public.' || e.name) IS NOT NULL)::text || '/14'
  UNION ALL
  SELECT
    'required_indexes',
    CASE WHEN (SELECT count(*) FROM expected_indexes i WHERE EXISTS (
                 SELECT 1 FROM pg_indexes pg
                 WHERE pg.schemaname = 'public' AND pg.indexname = i.name)) = 19
         THEN 'PASS' ELSE 'FAIL' END,
    'present=' || (SELECT count(*) FROM expected_indexes i WHERE EXISTS (
                 SELECT 1 FROM pg_indexes pg
                 WHERE pg.schemaname = 'public' AND pg.indexname = i.name))::text || '/19'
  UNION ALL
  SELECT
    'migration_state',
    CASE WHEN (SELECT count(*) FROM expected_migrations m WHERE EXISTS (
                 SELECT 1 FROM schema_migrations s WHERE s.filename = m.filename)) = 7
         THEN 'PASS' ELSE 'FAIL' END,
    'applied=' || (SELECT count(*) FROM expected_migrations m WHERE EXISTS (
                 SELECT 1 FROM schema_migrations s WHERE s.filename = m.filename))::text || '/7'
  UNION ALL
  SELECT
    'password_change_flag',
    CASE WHEN EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'users'
        AND column_name = 'password_change_required'
        AND data_type = 'boolean'
        AND is_nullable = 'NO'
        AND column_default = 'false'
    ) THEN 'PASS' ELSE 'FAIL' END,
    'users.password_change_required: boolean NOT NULL DEFAULT FALSE'
  UNION ALL
  SELECT
    'permit_text_fields',
    CASE WHEN (
      SELECT count(*) FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'disbursement_permits'
        AND column_name IN ('requesting_entity_text', 'sector_text')
        AND data_type = 'text'
    ) = 2 AND EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'disbursement_permits'
        AND column_name = 'requesting_entity_id'
        AND is_nullable = 'YES'
    ) THEN 'PASS' ELSE 'FAIL' END,
    'requesting_entity_text/sector_text text columns, requesting_entity_id nullable'
  UNION ALL
  SELECT
    'foreign_keys',
    CASE WHEN (SELECT count(*) FROM pg_constraint
               WHERE contype = 'f' AND connamespace = 'public'::regnamespace) >= 28
         THEN 'PASS' ELSE 'FAIL' END,
    'count=' || (SELECT count(*) FROM pg_constraint
                 WHERE contype = 'f' AND connamespace = 'public'::regnamespace)::text || ' (minimum 28)'
  UNION ALL
  SELECT 'orphans_devices_users',
    CASE WHEN (SELECT count(*) FROM devices d LEFT JOIN users u ON u.id = d.user_id
               WHERE u.id IS NULL) = 0 THEN 'PASS' ELSE 'FAIL' END,
    'orphan rows must be 0'
  UNION ALL
  SELECT 'orphans_sessions_users',
    CASE WHEN (SELECT count(*) FROM sessions s LEFT JOIN users u ON u.id = s.user_id
               WHERE u.id IS NULL) = 0 THEN 'PASS' ELSE 'FAIL' END,
    'orphan rows must be 0'
  UNION ALL
  SELECT 'orphans_permits_projects',
    CASE WHEN (SELECT count(*) FROM disbursement_permits p LEFT JOIN projects r ON r.id = p.project_id
               WHERE r.id IS NULL) = 0 THEN 'PASS' ELSE 'FAIL' END,
    'orphan rows must be 0'
  UNION ALL
  SELECT 'orphans_items_permits',
    CASE WHEN (SELECT count(*) FROM disbursement_items i LEFT JOIN disbursement_permits p ON p.id = i.permit_id
               WHERE p.id IS NULL) = 0 THEN 'PASS' ELSE 'FAIL' END,
    'orphan rows must be 0'
  UNION ALL
  SELECT 'orphans_imports_users',
    CASE WHEN (SELECT count(*) FROM import_operations i LEFT JOIN users u ON u.id = i.user_id
               WHERE u.id IS NULL) = 0 THEN 'PASS' ELSE 'FAIL' END,
    'orphan rows must be 0'
  UNION ALL
  SELECT 'orphans_idempotency_users',
    CASE WHEN (SELECT count(*) FROM sync_idempotency_records r LEFT JOIN users u ON u.id = r.user_id
               WHERE u.id IS NULL) = 0 THEN 'PASS' ELSE 'FAIL' END,
    'orphan rows must be 0'
  UNION ALL
  SELECT 'sync_seq_columns',
    CASE WHEN (SELECT count(*) FROM information_schema.columns
               WHERE table_schema = 'public' AND column_name = 'sync_seq'
                 AND table_name IN ('projects','sectors','units','requesting_entities','disbursement_permits')) = 5
         THEN 'PASS' ELSE 'FAIL' END,
    'expected on 5 tracked tables'
  UNION ALL
  SELECT 'idempotency_unique_key',
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'sync_idempotency_records'
        AND indexdef ILIKE '%UNIQUE%user_id%device_id%idempotency_key%')
      THEN 'PASS' ELSE 'FAIL' END,
    'unique (user_id, device_id, idempotency_key) required'
  UNION ALL
  SELECT 'permit_number_not_unique',
    CASE WHEN (SELECT count(*) FROM pg_constraint c
               WHERE c.conrelid = 'public.disbursement_permits'::regclass
                 AND c.contype IN ('u','p')
                 AND EXISTS (
                   SELECT 1 FROM unnest(c.conkey) AS k(attnum)
                   JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                   WHERE a.attname = 'permit_number')) = 0
         THEN 'PASS' ELSE 'FAIL' END,
    'accepted business rule: duplicate paper permit numbers remain allowed'
)
SELECT check_name, status, detail FROM checks ORDER BY check_name;
