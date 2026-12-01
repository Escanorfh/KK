-- Phase 5: Excel import/export history

CREATE TABLE IF NOT EXISTS import_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id UUID NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id),
  device_id UUID NULL REFERENCES devices(id),
  source TEXT NOT NULL DEFAULT 'excel',
  file_name TEXT NULL,
  file_hash TEXT NULL,
  template_version TEXT NULL,
  status TEXT NOT NULL CHECK (status IN ('started','validated','committed','cancelled','failed')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  invalid_rows INTEGER NOT NULL DEFAULT 0,
  accepted_rows INTEGER NOT NULL DEFAULT 0,
  rejected_rows INTEGER NOT NULL DEFAULT 0,
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_import_operations_user_created ON import_operations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_operations_status ON import_operations (status);
CREATE INDEX IF NOT EXISTS idx_import_operations_file_hash ON import_operations (file_hash);
