-- Record incremental migration filenames after applying migrations/001..007 with psql.
-- Run ONLY after all seven migration files have succeeded. Never run before them:
-- recording a filename marks it as applied to the migration runner.
-- Idempotent: re-running does not create duplicates or change existing rows.
INSERT INTO schema_migrations (filename) VALUES
  ('001_init_auth.sql'),
  ('002_business_core.sql'),
  ('003_sync.sql'),
  ('004_imports.sql'),
  ('005_hardening.sql'),
  ('006_password_change_required.sql'),
  ('007_text_fields.sql')
ON CONFLICT (filename) DO NOTHING;
