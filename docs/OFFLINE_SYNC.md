# Offline Sync (Phase 4 - Implemented)

## Status
Implemented locally on `master` working tree for Phase 4. Verified by desktop SQLite tests and API sync integration tests against an isolated local PostgreSQL cluster. Wasmer connectivity remains unverified.

## Architecture
- **Central source of truth:** PostgreSQL.
- **Local durable store:** SQLite in Electron `app.getPath('userData')/data/disbursement.sqlite` (never in install dir).
- **SQLite config:** `journal_mode=WAL`, `foreign_keys=ON`, `synchronous=NORMAL`, `busy_timeout=5000`.
- **Migrations:** versioned in `apps/desktop/electron/db/index.ts`, tracked in `schema_migrations`.
- **Renderer boundary:** no direct DB/filesystem access. Narrow validated IPC exposed via preload (`contextBridge`, `contextIsolation=true`, `nodeIntegration=false`, `sandbox=true`).

## Local SQLite Schema
- `schema_migrations` - applied migrations.
- `local_meta` - device UUID, current user/session pointers.
- `cached_users` - minimal user metadata (no passwords, no raw tokens).
- `cached_sessions` - session metadata only; raw auth token stored in OS secure storage via Electron `safeStorage` encrypted file.
- `device_metadata` - device identity/cache.
- `cached_projects`, `cached_sectors`, `cached_requesting_entities`, `cached_units` - reference data cache with `sync_seq`.
- `local_permits` - local permit records, UUID PK, sync state, base/server versions, soft delete.
- `local_permit_items` - local line items.
- `outbox_operations` - durable outbox.
- `sync_metadata` - pull cursor/checkpoints and sync state.
- `local_conflicts` - preserved local/server conflict snapshots.

## Outbox
Each operation stores: `id` (UUID), `idempotency_key` (UUID), `device_uuid`, `user_id`, `entity_type`, `entity_id`, `operation_type` (`create|update|delete`), `payload_json`, `base_server_version`, `local_seq`, `created_at`, `retry_count`, `status` (`pending|processing|synced|conflict|failed`), `last_error`, `last_attempt_at`, `synced_at`, `server_result_json`.

Behavior:
- Permit+items+outbox written atomically in one SQLite transaction.
- Pending ops survive restart; processing ops reset to pending on startup recovery.
- Local create edited before sync coalesces into pending create payload. Delete of unsynced create removes pending create op and marks local tombstone synced.
- Synced permit edits create/update outbox ops; repeated local edits coalesce pending update.

## Sync Protocol (HTTP, Vercel-safe)
- `POST /api/sync/push` - bounded batch upload. Auth required. Device ownership validated. Returns per-operation results. Per-op idempotent by `(user_id, device_id, idempotency_key)`.
- `GET /api/sync/pull?cursor=0&limit=100&deviceId=...` - unified change feed ordered by global `sync_seq`. Returns permits, permit items, reference data, `nextCursor`, `hasMore`.

Cursor/checkpoint:
- Server assigns monotonic `sync_seq` from `sync_change_seq` sequence on tracked tables; triggers bump on UPDATE.
- Pull uses unified feed `WHERE sync_seq > cursor ORDER BY sync_seq ASC LIMIT N`.
- Client advances local checkpoint only after changes are applied locally in a SQLite transaction.

## Server-side Idempotency
- Table: `sync_idempotency_records` with unique `(user_id, device_id, idempotency_key)`.
- Operation apply + idempotency record write occur in same DB transaction; savepoint used for permanent PG errors.
- Duplicate/retry returns stored result; concurrent duplicates handled by transaction/unique constraint.

## Conflict Handling
- Update/delete push includes `baseVersion`. Server compares with current permit `version`.
- Stale version => per-op `conflict` result with server snapshot; no silent overwrite.
- Desktop stores conflict in `local_conflicts` and marks permit/outbox as conflict.
- Sync Center allows: review local vs server, keep server, or apply local as a fresh update based on current server version after explicit review.
- Pull-detected server advancement while local pending ops exist also creates/updates local conflict and does not overwrite local pending payload.

## Reference Data Sync
- Projects, sectors, requesting entities, units cached locally with `sync_seq`.
- Offline permit entry uses cached reference data.
- Reference data admin remains online-only in Phase 4.
- Cached ref updates applied during pull; inactive/deleted refs remain identifiable (no silent replacement).

## Auth/Device/Account Switching
- Reuses existing auth/device registration. Sync requires active session token (Bearer) and registered device owned by user.
- Expired/revoked session: sync stops with clear error; pending outbox remains.
- Outbox/permits are user-scoped in SQLite; account switch does not delete pending ops and does not mix user data.

## Automatic Sync
- Startup after app ready.
- After login/session set.
- After successful local write (debounced by calling syncNow).
- Periodic while active (60s interval).
- Online event from renderer triggers sync.
- Manual "Sync Now" in Sync Center. No overlapping runs; bounded batches; transient backoff in engine.

## Known Limitations
- Wasmer PostgreSQL connectivity not verified.
- Electron runtime packaging/rebuild of native `better-sqlite3` not fully validated in this sandbox.
- Login requires connectivity; offline access relies on cached session metadata and locally stored data.
- Reference data admin is online-only.
- Conflict resolution "apply local" creates a new update operation; user must review before applying.