-- Record incremental migration filenames after applying migrations/001..006 with psql.
-- Run ONLY after all six migration files have succeeded. Never run before them:
-- recording a filename marks it as applied to the migration runner.
-- Idempotent: re-running does not create duplicates or change existing rows.
INSERT INTO schema_migrations (filename) VALUES
  ('001_init_auth.sql'),
  ('002_business_core.sql'),
  ('003_sync.sql'),
  ('004_imports.sql'),
  ('005_hardening.sql'),
  ('006_password_change_required.sql')
ON CONFLICT (filename) DO NOTHING;
