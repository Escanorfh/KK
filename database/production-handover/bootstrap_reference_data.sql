-- SARF approved default reference data only.
-- This file intentionally creates NO projects, sectors, units or business records.
-- It is idempotent and safe to re-run: no duplicate requesting entity is created.
-- The application's bootstrap service performs the same guard after the first
-- administrator is created, so running this file is normally unnecessary.

INSERT INTO requesting_entities (
  name, is_active, is_default, created_by_user_id, updated_by_user_id
)
SELECT
  'ورشة الموقع',
  TRUE,
  TRUE,
  u.id,
  u.id
FROM (
  SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1
) u
WHERE NOT EXISTS (
  SELECT 1
  FROM requesting_entities re
  WHERE re.name = 'ورشة الموقع'
     OR re.is_default = TRUE
);
