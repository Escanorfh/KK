# Architecture Decisions

## Status
Living document. Updated through Phase 4 implementation. Items marked **PROPOSED** require owner confirmation before being treated as final.

## 1. System Purpose
Business-critical system for registering, reviewing, auditing, and synchronizing outgoing gate movements based on physical paper disbursement permits (أذونات صرف). Not a generic inventory system.

## 2. Core Priorities
1. Data integrity
2. Accuracy
3. Traceability and auditability
4. Reliability and offline data safety
5. Usability and workflow efficiency
6. Visual appearance

## 3. Architectural Principle
**Single-Operator Today, Multi-User Ready Architecture.**
- Current: one operator enters requests.
- Architecture must support multiple identifiable users, concurrent operations, multiple desktop installations, and user/device-attributed audit/sync from day one.
- Avoid unnecessary enterprise complexity, but do not create single-user assumptions requiring major redesign.

## 4. Approved Stack
- Frontend: Next.js, React, TypeScript, Tailwind CSS, Arabic-first RTL
- Backend: Node.js, Express.js, TypeScript, REST API, Vercel Serverless Functions
- Central DB: PostgreSQL on Wasmer (source of truth)
- Desktop: Electron (Windows), React UI shared where practical, SQLite offline persistence
- Repo: npm workspaces monorepo

## 5. Monorepo Boundaries
- `apps/web`: web UI
- `apps/api`: REST API, Vercel-compatible entrypoint
- `apps/desktop`: Electron shell + local persistence/sync
- `packages/shared`: shared types/constants
- `packages/validation`: Zod validation schemas (shared rules)
- `packages/contracts`: API contracts/types
- `packages/database`: DB client/migration helpers

## 6. Data Authority
- PostgreSQL: central source of truth.
- SQLite: local offline persistence for Electron only; never source of truth after successful sync.
- Backend: authoritative for central validation, authorization, idempotency, and audit writes.
- Clients: UX validation only; never authoritative.

## 7. Identity and Audit
- Every permit/item has internal UUID primary key. Paper permit number is ordinary business data, not PK, no uniqueness constraint.
- Every record must preserve user ID, device ID, creation timestamp, last modification timestamp, and sync state where applicable.
- Audit events immutable through normal operations. No secrets/hashes in audit data.

## 8. Offline/Sync (Implemented - Phase 4)
- Desktop SQLite DB in Electron `userData/data/disbursement.sqlite`; WAL, FK ON, versioned migrations.
- Durable outbox in same SQLite transaction as local permit/item write. Statuses: `pending`, `processing`, `synced`, `conflict`, `failed`.
- Stable operation UUID + idempotency key per outbox op. Local coalescing: unsynced create edits update create payload; unsynced create delete removes pending create; synced-record edits coalesce pending update.
- Sync protocol: bounded HTTP push/pull suitable for Vercel serverless. Push returns per-op results; pull returns unified `sync_seq` cursor feed.
- Server idempotency: persistent `sync_idempotency_records` unique on `(user_id, device_id, idempotency_key)`; apply+record in same transaction.
- Conflicts: stale `baseVersion` yields explicit conflict with server snapshot; local conflict record preserved; no silent overwrite. Sync Center supports keep-server or reapply-local-as-new-update on current server version.
- Automatic sync: startup, login, after local write, online event, periodic while active; manual Sync Now. No overlapping runs.

## 9. Vercel Serverless Constraints
- No in-memory persistent state, no local persistent files, no long-running background workers, no process-level queues.
- Express app exported via serverless-compatible handler.
- PostgreSQL connection strategy must be compatible with serverless invocation model; pooling/connection limits to be validated against Wasmer/Vercel constraints.
- If Wasmer connection method is incompatible with Vercel, document exact blocker and propose smallest compatible solution; do not silently change provider.

## 10. Security Baseline
- Argon2id or bcrypt password hashing.
- No plaintext passwords, no password hashes in frontend responses.
- Secure sessions/tokens, protected private routes, logout.
- No public self-registration; secure initial admin provisioning script/env bootstrap.
- Rate limiting for login, secure headers, CORS restrictions, parameterized queries/safe ORM.
- No secrets in repo or `NEXT_PUBLIC_*`.

## 11. Open Decisions / Remaining Assumptions
- Serial uniqueness rule business meaning (no DB uniqueness - confirmed; no extra warning behavior implemented).
- Edit/correction/deletion policy details and permissions (Phases 3-4: authenticated users can edit/soft-delete; no fine-grained RBAC).
- Excel import template/column schema.
- Conflict resolution beyond current Sync Center actions (keep server / reapply local as new update).
- Auth method for future roles/account management and password reset/admin flows.
- Exact item fields/mandatory status/tab order (Phase 3 assumption remains: `item_name` required; `quantity` optional numeric; `unit_id` optional reference to units; `unit_text` optional; `notes` optional).
- Backend deployment model on Vercel if Wasmer connectivity/pooling constraints block production use.

## 12. Phase 1 Implementation Notes
- Created monorepo skeleton with npm workspaces.
- Created basic Next.js web shell, Express API health endpoint, Electron shell.
- Created shared package skeletons.

## 13. Phase 2 Implementation Notes
- Database package enhanced: env config validation, pool, transaction helper, migration runner, migration tracking table.
- Migration `001_init_auth.sql`: `users`, `devices`, `sessions`, `audit_logs` with UUID PKs, FKs, indexes, checks.
- Auth: bcryptjs password hashing, SHA-256 session token hash in DB, HTTP-only cookie + Bearer token support, login rate limiting, generic login failure, logout revocation, protected route middleware.
- Bootstrap: idempotent env-based admin provisioning script (`db:bootstrap-admin`), no default/hardcoded credentials.
- Device registration: authenticated endpoint, per-user device ownership conflict protection, `x-device-id` context resolution.
- Tests: vitest/supertest integration tests pass against isolated local PostgreSQL 18 test cluster.
- Vercel/Wasmer: Express handler compatible; Wasmer connectivity not verified (no credentials). Rate limiter is in-memory per instance (serverless limitation documented).

## 14. Phase 3 Implementation Notes
- Migration `002_business_core.sql` adds reference data and permit tables. Paper permit number has no unique constraint.
- Permit+items writes are atomic via DB transactions. Optimistic concurrency enforced by `version`; stale updates return 409.
- Audit logs capture create/update/delete for permits and reference data; permit updates include before/after snapshots. No secrets stored.
- Web UI uses Next.js app router, Arabic RTL, Tailwind; AppShell + PermitForm components; accessible action buttons alongside right-click context menu.

## 15. Phase 4 Implementation Notes
- Migration `003_sync.sql` adds `sync_change_seq`, per-table `sync_seq` + bump triggers, `sync_idempotency_records`, and `sync_device_checkpoints`.
- Sync API: `POST /api/sync/push` (bounded batch, per-op idempotent, per-op result, device ownership check) and `GET /api/sync/pull` (unified cursor feed). Auth login now returns raw `token` for desktop secure storage.
- Electron desktop: SQLite in `userData`, narrow validated IPC via preload, `safeStorage`-encrypted token file, SyncEngine with startup/login/local-write/online/periodic/manual triggers and no-overlap guard.
- Web UI: desktop-aware `apiFetch` routes permit/ref-data reads and local writes through IPC when `window.desktop.isDesktop`; Sync Center page shows statuses, outbox, conflicts, and resolution actions.
- Reference data admin is online-only in desktop mode; cached reference data used for offline permit entry.
- Tests: desktop Vitest covers SQLite init/migrations/persistence/outbox/coalescing/conflicts/sync engine retry/cursor/auth-expiry/account scoping; API Vitest covers push idempotency/concurrency/conflicts/partial batch/pull cursor. Workspace typecheck/build pass.
