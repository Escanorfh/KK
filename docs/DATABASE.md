# Database (Phase 2)

## Status
Phase 2 implemented locally. Migrations verified against an isolated local PostgreSQL 18 test cluster. **Wasmer-hosted PostgreSQL connectivity not verified** (no credentials/config provided).

## Central Database
- Engine: PostgreSQL
- Planned host: Wasmer (central source of truth)
- Driver: `pg` (node-postgres)
- Connection config: `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`, `DATABASE_POOL_MAX`

## Migrations
- Location: `database/migrations/*.sql`
- Tracking table: `schema_migrations(filename TEXT UNIQUE, applied_at TIMESTAMPTZ)`
- Runner: `packages/database/src/migrate.ts` (`runMigrations`, `getMigrationStatus`)
- Execution: SQL files run in order inside a transaction; filename recorded in same transaction.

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

## Not Implemented Yet
- Permit/item/reference data tables
- Sync/idempotency tables
- SQLite local schema (Phase 4)