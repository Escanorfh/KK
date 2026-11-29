# Offline Sync Design (Draft)

## Status
Draft - Phase 1/4 planning. Not implemented.

## Requirements
- Electron desktop must create/edit permits without internet.
- SQLite persists permits, items, reference data, local user/device context, outbox operations, sync metadata, local version info.
- Outbox pattern: save business data + outbox operation in same SQLite transaction. Acknowledge success only after commit.
- No in-memory queue. Outbox survives restart.
- Auto sync on connectivity restoration; manual retry available.
- Idempotency keys prevent duplicate creation.
- Never mark synchronized before backend confirms durable persistence.
- Conflicts: never silently overwrite. Preserve local and server versions, mark conflicted, explain to user, controlled resolution workflow.

## Planned Outbox Fields
- `operation_id` (UUID)
- `entity_type`
- `entity_id` (UUID)
- `operation_type`
- `user_id`
- `device_id`
- `payload`
- `created_at`
- `retry_count`
- `status`
- `last_error`
- `idempotency_key`

## Sync States (PROPOSED)
- `local_pending`
- `sync_in_progress`
- `synced`
- `sync_failed`
- `conflict_detected`

## Open Decisions
- Conflict resolution policy
- Sync trigger mode details (automatic on reconnect confirmed in spec; polling/interval details TBD)
- Offline edit scope for already-synced records
- Reference data sync strategy
