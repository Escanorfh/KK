# Database Design (Draft)

## Status
Draft - Phase 1. No migrations executed yet.

## Central Database (PostgreSQL on Wasmer)
Source of truth for all centrally synchronized data.

## Planned Entities
- `users` - identifiable accounts; password hash stored securely; no public self-registration
- `devices` - desktop installation identities (stable UUID)
- `projects` - reference data
- `sectors` - reference data
- `requesting_entities` - reference data
- `units` - reference data
- `disbursement_permits` - permit header; internal UUID PK; paper serial number as ordinary data (no uniqueness constraint)
- `disbursement_items` - items belonging to permit
- `audit_logs` - immutable audit events
- `sync_operations` / `idempotency_records` - sync/idempotency tracking

## Required Record Metadata
Every business record must preserve where applicable:
- `id` (UUID)
- `created_by_user_id`
- `originating_device_id`
- `created_at`
- `updated_at`
- `sync_status`
- `deleted_at` / deletion status
- `version` for optimistic concurrency

## Integrity Rules
- UUID primary keys
- Foreign keys and appropriate indexes
- Transactions for permit + items creation
- Soft deletion by default for business records
- No uniqueness constraint on paper permit serial number (global or per project)

## Local Database (SQLite - Electron)
Planned to persist permits, items, reference data, local user/device context, outbox operations, sync metadata, and local version info. Detailed schema in Phase 4.
