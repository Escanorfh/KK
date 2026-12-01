# Database (Phase 6 hardening notes)

## Status
Phases 1-5 implemented locally. Migrations 001-005 verified against an isolated local PostgreSQL test cluster. **Wasmer-hosted PostgreSQL connectivity not verified** (no credentials/config provided). Phase 6 connection bounds, rollback safety, migration locking and additive indexes are documented in [PHASE6.md](PHASE6.md). Desktop SQLite schema/migrations, including Phase 5 local Excel support, implemented and tested locally.

## Central Database
- Engine: PostgreSQL
- Planned host: Wasmer (central source of truth)
- Driver: `pg` (node-postgres)
- Connection config: `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`, `DATABASE_POOL_MAX` (1-20, default 5)
- Bounded lifecycle: 5s connection timeout, 30s idle timeout, 1800s max lifetime, 5s `statement_timeout`
- Migrations are serialized with a PostgreSQL advisory lock; `withTransaction` preserves the original error if rollback fails

## Migrations
- Location: `database/migrations/*.sql`
- Tracking table: `schema_migrations(filename TEXT UNIQUE, applied_at TIMESTAMPTZ)`
- Runner: `packages/database/src/migrate.ts` (`runMigrations`, `getMigrationStatus`)
- Execution: SQL files run in order inside a transaction; filename recorded in same transaction.
- Migration files must be UTF-8 without a byte-order mark; a BOM before `--` comments causes PostgreSQL syntax errors.

### Commands
```bash
# from repo root (requires DATABASE_URL)
npm run db:migrate -w @disbursement/api
```

## Implemented Schema (001_init_auth.sql)

### users
- `id` UUID PK default `gen_random_uuid()`
- `username` TEXT UNIQUE NOT NULL
- `password_hash` TEXT NOT NULL
- `display_name` TEXT NOT NULL
- `status` TEXT NOT NULL default `active` CHECK (`active`,`disabled`)
- `created_at` TIMESTAMPTZ NOT NULL default `NOW()`
- `updated_at` TIMESTAMPTZ NOT NULL default `NOW()`
- Index: `idx_users_status`

### devices
- `id` UUID PK
- `device_uuid` UUID UNIQUE NOT NULL
- `user_id` UUID NOT NULL FK -> `users(id)` ON DELETE CASCADE
- `device_name` TEXT NOT NULL
- `platform` TEXT NOT NULL
- `app_version` TEXT NOT NULL
- `status` TEXT NOT NULL default `active` CHECK (`active`,`disabled`)
- `last_seen_at` TIMESTAMPTZ NOT NULL default `NOW()`
- `created_at`, `updated_at` TIMESTAMPTZ NOT NULL
- Indexes: `idx_devices_user_id`, `idx_devices_status`

### sessions
- `id` UUID PK
- `user_id` UUID NOT NULL FK -> `users(id)` ON DELETE CASCADE
- `token_hash` TEXT UNIQUE NOT NULL (SHA-256 hash of raw session token)
- `expires_at` TIMESTAMPTZ NOT NULL
- `revoked_at` TIMESTAMPTZ NULL
- `created_at` TIMESTAMPTZ NOT NULL
- Indexes: `idx_sessions_user_id`, `idx_sessions_expires_at`, `idx_sessions_revoked_at`

### audit_logs
- `id` UUID PK
- `user_id` UUID NULL FK -> `users(id)` ON DELETE SET NULL
- `device_id` UUID NULL FK -> `devices(id)` ON DELETE SET NULL
- `action` TEXT NOT NULL
- `entity_type` TEXT NOT NULL
- `entity_id` UUID NULL
- `metadata` JSONB NOT NULL default `{}`
- `created_at` TIMESTAMPTZ NOT NULL
- Indexes: user, device, action, entity(type,id), created_at

## Implemented Schema (002_business_core.sql)

### projects / sectors / units
- `id` UUID PK
- `name` TEXT NOT NULL
- `is_active` BOOLEAN NOT NULL default TRUE
- `created_by_user_id`, `updated_by_user_id` UUID NOT NULL FK -> users
- `created_at`, `updated_at` TIMESTAMPTZ NOT NULL
- `deleted_at` TIMESTAMPTZ NULL (soft delete)
- Indexes on (is_active, name), deleted_at

### requesting_entities
- Same as above plus `is_default` BOOLEAN NOT NULL default FALSE
- Idempotent seed attempts to insert `ورشة الموقع` as default when `admin` user exists

### disbursement_permits
- `id` UUID PK
- `permit_number` TEXT NOT NULL (**no unique constraint** - paper number may repeat freely)
- `permit_date` DATE NOT NULL
- `project_id` UUID NOT NULL FK -> projects
- `sector_id` UUID NULL FK -> sectors
- `requesting_entity_id` UUID NOT NULL FK -> requesting_entities
- `notes` TEXT NULL
- `created_by_user_id`, `updated_by_user_id` UUID NOT NULL FK -> users
- `created_by_device_id`, `updated_by_device_id` UUID NULL FK -> devices
- `version` INTEGER NOT NULL default 1 (optimistic concurrency)
- `deleted_at` TIMESTAMPTZ NULL, `deleted_by_user_id` UUID NULL FK -> users
- `created_at`, `updated_at` TIMESTAMPTZ NOT NULL
- Indexes: permit_number, permit_date desc, project/sector/requesting_entity/created_by/deleted_at/created_at

### disbursement_items
- `id` UUID PK
- `permit_id` UUID NOT NULL FK -> disbursement_permits ON DELETE CASCADE
- `line_number` INTEGER NOT NULL >= 1, UNIQUE(permit_id, line_number)
- `item_name` TEXT NOT NULL
- `quantity` NUMERIC(14,3) NULL (optional; no invented mandatory business rule)
- `unit_id` UUID NULL FK -> units
- `unit_text` TEXT NULL
- `notes` TEXT NULL
- `created_at`, `updated_at` TIMESTAMPTZ NOT NULL

## Implemented Schema (003_sync.sql)
- `sync_change_seq` BIGINT sequence for global change feed cursor.
- `sync_seq` BIGINT columns + indexes on `projects`, `sectors`, `requesting_entities`, `units`, `disbursement_permits`.
- `bump_sync_seq()` trigger on UPDATE for tracked tables (inserts get default nextval).
- `sync_idempotency_records`: unique `(user_id, device_id, idempotency_key)`, stores operation/result/status for idempotent push.
- `sync_device_checkpoints`: optional server-side checkpoint storage `(user_id, device_id, last_pull_seq)`.

## Implemented Schema (004_imports.sql)
- `import_operations`: durable Excel import history and commit claim.
  - `id` UUID PK; `operation_id` UUID NOT NULL **UNIQUE** (explicit client/supplied operation ID).
  - `user_id` UUID NOT NULL FK -> users; `device_id` UUID NULL FK -> devices (audit attribution from authenticated session).
  - `source` TEXT default `excel`; `file_name`, `file_hash` (SHA-256), `template_version` nullable.
  - `status` CHECK (`started`, `validated`, `committed`, `cancelled`, `failed`).
  - Counts: `total_rows`, `valid_rows`, `invalid_rows`, `accepted_rows`, `rejected_rows` (all INTEGER default 0).
  - `summary` JSONB default `{}` (errors/warnings/created permit IDs), `error_message` TEXT NULL.
  - `started_at`, `completed_at`, `created_at`, `updated_at` TIMESTAMPTZ.
  - Indexes: `(user_id, created_at DESC)`, `status`, `file_hash`.
- Commit claim uses `INSERT ... ON CONFLICT (operation_id) DO NOTHING`; a second commit for the same operation ID is rejected with `DUPLICATE_IMPORT`. The successful write updates history in the same transaction as permit/item inserts and audit logs.

## SQLite Local Schema (Electron)
Location: `app.getPath('userData')/data/disbursement.sqlite` (WAL, FK ON).
Migrations tracked in `schema_migrations`.
Tables: `local_meta`, `cached_users`, `cached_sessions` (metadata only), `device_metadata`, `cached_projects`, `cached_sectors`, `cached_requesting_entities`, `cached_units`, `local_permits`, `local_permit_items`, `outbox_operations`, `sync_metadata`, `local_conflicts`.

Phase 5 additions use existing local tables:
- `local_meta` keys `import_history:<operationId>` store local import summaries.
- `local_meta` keys `import_duplicate:<operationId>` provide duplicate-commit protection for local imports.
- Offline Excel commit writes local permits/items, history, and outbox create operations atomically; no new SQLite table was required.

## Implemented Schema (005_hardening.sql)
- Safe FK lifecycle: `import_operations.device_id` uses `ON DELETE SET NULL`.
- Idempotent default requesting-entity guard without duplicate creation.
- Partial/composite indexes for permit list ordering, audit entity+time, import history, and active reference names.
- Bootstrap also ensures the default requesting entity exists after the first admin is created on a fresh database.

See [PHASE6.md](PHASE6.md) for backup/restore strategy and verification status.

## Not Implemented Yet
- Full packaging/rebuild validation for Electron native modules in target environment
- Wasmer-hosted PostgreSQL connectivity verification
- Executed backup/restore drill
