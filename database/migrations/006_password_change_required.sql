-- Phase 7: additive first-login password-change flag.
-- Existing accounts are unaffected (DEFAULT FALSE). Only accounts created by the
-- env-driven bootstrap with a temporary password are flagged TRUE.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_change_required BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_users_password_change_required
  ON users (password_change_required) WHERE password_change_required = TRUE;
