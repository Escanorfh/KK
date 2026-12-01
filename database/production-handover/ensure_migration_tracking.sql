-- Idempotent bootstrap for the migration tracking table.
-- The application's migration runner creates this table automatically. This file exists
-- ONLY for operators applying migrations/001..005 directly with psql. It never modifies
-- business tables and is safe to re-run.
CREATE TABLE IF NOT EXISTS schema_migrations (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
