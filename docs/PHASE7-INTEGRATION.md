# Phase 7 — Integration validation matrix

Status values: **PASS** (verified locally with evidence in this workspace), **PARTIAL** (implemented and locally verified, but the external target cannot be exercised here), **BLOCKED** (requires user action or external access), **FAIL** (a test failed). No BLOCKED item is marked PASS.

## How to reproduce the local evidence

```bash
cd D:\work\sarf
npm run typecheck                 # all workspace packages: PASS
npm test                          # API 69/69, desktop 30/30: PASS
npm run build:web:vercel          # web + shared packages: PASS
npm run build:api:vercel          # API + shared packages: PASS
```

API tests use an isolated PostgreSQL cluster at `127.0.0.1:55433` and temporary databases; migrations are applied by the real runner and tables are truncated between cases. Desktop tests use isolated temporary SQLite files. No production data or credentials are used.

## Scenario matrix

### Authentication, bootstrap and session security

| Scenario | Status | Evidence |
| --- | --- | --- |
| Password hashing/verification; no plaintext storage | PASS | `apps/api/tests/auth.test.ts` — "hashes and verifies passwords" |
| Login sets a session cookie; invalid credentials return a generic error | PASS | `auth.test.ts` — login / invalid credential cases |
| `GET /api/auth/me` resolves a valid session; protected routes reject missing sessions | PASS | `auth.test.ts` — current user / protected route cases |
| Expired sessions rejected; logout revokes the session | PASS | `auth.test.ts` — expired session / logout cases |
| Env-driven bootstrap creates `farouk`-style admin only when missing; never overwrites | PASS | `bootstrap.test.ts` — create / idempotent / missing-credentials cases |
| Temporary bootstrap password is bcrypt-hashed and flagged for forced change | PASS | `password-change.test.ts` — flagged admin creation case |
| Repeat bootstrap does not reset password or clear the forced-change flag | PASS | `password-change.test.ts` — repeat bootstrap case |
| Flagged account limited to `me` / `logout` / `change-password`; other routes return `403 PASSWORD_CHANGE_REQUIRED` | PASS | `password-change.test.ts` — restricted-flow case |
| Weak, mismatched, reused and incorrect passwords rejected; success clears flag, keeps current session, revokes other sessions and writes an audit event | PASS | `password-change.test.ts` — four cases |
| Ordinary (unflagged) users keep normal access | PASS | `password-change.test.ts` — "leaves ordinary users unaffected" |
| Real bootstrap of username `farouk` against the production database | BLOCKED | Requires the user-supplied temporary password and the real `DATABASE_URL`; no credentials available here. |

### Permits, reference data and database attribution/transactions

| Scenario | Status | Evidence |
| --- | --- | --- |
| Reference data authenticated CRUD and soft delete; input validation | PASS | `phase3.test.ts` — reference-data cases |
| Permit created atomically with multiple items; creator and `created_at` preserved on edit | PASS | `phase3.test.ts` — create / edit cases |
| Failure rolls back permit creation atomically | PASS | `phase3.test.ts` — rollback case (forced DB error) |
| Duplicate paper permit numbers accepted (accepted business rule) | PASS | `phase3.test.ts` — duplicate-number case |
| Permit listing/filtering, stale-version conflict, soft delete hidden from listing | PASS | `phase3.test.ts` — list / conflict / soft-delete cases |
| Audit records written for create, update and delete | PASS | `phase3.test.ts` — audit case |
| DB config validation, bounded timeouts, idempotent migrations, advisory-lock serialization | PASS | `db.test.ts` — 8 cases |
| Handover SQL: fresh and raw-SQL incremental paths, 14 tables / 17 indexes / 28 FKs / 6 migrations, no orphans | PASS | `database/production-handover/verification.sql` run on two isolated PostgreSQL 18 databases (Stage 2) |
| Same checks on the real Wasmer PostgreSQL endpoint | BLOCKED | No endpoint URL or credentials supplied; verifier exists but was only dry-run locally. |

### Sync, idempotency and conflict handling (server)

| Scenario | Status | Evidence |
| --- | --- | --- |
| Unauthenticated/invalid push rejected; create applied idempotently | PASS | `phase4.test.ts` — push auth / idempotent create |
| Concurrent duplicate requests produce one claim, permit and audit entry | PASS | `phase4.test.ts` concurrent case; `phase6-sync.test.ts` concurrent create/update cases |
| Update/soft-delete with version conflict detection; second idempotency key for same entity rejected | PASS | `phase4.test.ts`; `phase6-sync.test.ts` |
| Partial batch results and pull cursor advances correctly | PASS | `phase4.test.ts` — partial batch case |
| Pull does not expose another user's permits or reference data; device must be active and owned by the caller | PASS | `phase6-sync.test.ts` — two isolation/device cases |
| Sync push cannot update or delete another user's permit | PASS | `phase6-sync.test.ts` — cross-user mutation case |

### Multi-user isolation, device registration and CSRF

| Scenario | Status | Evidence |
| --- | --- | --- |
| Device registered for authenticated user; UUID already owned by another user rejected; unauthenticated registration rejected | PASS | `device.test.ts` — 3 cases |
| Permit list/detail scoped to owner; cross-owner update/delete denied without mutation | PASS | `phase6-scoping.test.ts` — two cases |
| Audit, reports, Excel export and import history exclude other owners' data | PASS | `phase6-scoping.test.ts` — exclusion case |
| Cross-origin cookie mutations rejected; bearer and same-origin mutations allowed | PASS | `phase6-scoping.test.ts` — CSRF case |
| CSRF / CORS / cookie behavior on real Vercel origins | PARTIAL | Local tests cover logic; production behavior requires deployed origin configuration and is documented in `docs/VERCEL.md`. |

### Excel, reports and request limits

| Scenario | Status | Evidence |
| --- | --- | --- |
| Authentication required for Excel and report endpoints | PASS | `phase5.test.ts` |
| Stable Arabic template generated and downloadable | PASS | `phase5.test.ts` — template case |
| Invalid formats, malformed workbooks and >5 MB uploads rejected | PASS | `phase5.test.ts` — three cases |
| Missing headers do not persist; valid preview then import accepts duplicate numbers and multiple items | PASS | `phase5.test.ts` — two cases |
| Invalid rows skipped while valid rows import; cancel records history without persisting; batch rollback on later failure | PASS | `phase5.test.ts` — four cases |
| Duplicate commit of the same operation id prevented | PASS | `phase5.test.ts` — duplicate commit case |
| Arabic export with numeric quantities and formula-safe text; soft-deleted permits excluded by default | PASS | `phase5.test.ts` — two cases |
| Report aggregates correct and unitless quantities not mixed | PASS | `phase5.test.ts` — report case |
| Bounded performance with 1000 permits; eight simultaneous creates without lost writes | PASS | `phase6-performance.test.ts` — 2 cases |
| 1 MB JSON / 5 MB upload limits and function timeout on deployed Vercel | PARTIAL | Limits enforced in source and covered locally; deployed behavior/timeout remains BLOCKED in `docs/VERCEL.md`. |

### Desktop offline SQLite, outbox and sync engine

| Scenario | Status | Evidence |
| --- | --- | --- |
| WAL + foreign keys + migrations on open | PASS | `offline.test.ts` — initialization case |
| Offline permit + items + outbox created atomically; data survives reopen | PASS | `offline.test.ts` — create / restart cases |
| Pending create/update coalescing; unsynced create soft-delete; conflict record and both resolutions | PASS | `offline.test.ts` — four cases |
| Sync pushes pending create, applies result, advances pull cursor only after apply | PASS | `offline.test.ts` — two cases |
| Transient failure retry and expired session keep pending operations; outbox never lost | PASS | `offline.test.ts` — two cases |
| Account switch keeps pending operations scoped per user | PASS | `offline.test.ts` — account switching case |
| Offline Excel preview/commit/cancel/history/export and local reports | PASS | `phase5-offline.test.ts` — 6 cases |
| In-flight outbox ops immutable; list limit clamped; export/history/reports scoped to active user | PASS | `phase6-hardening.test.ts` — D1 and scoping cases |
| Reference cache applies only newer `sync_seq`; malformed rows do not abort pull | PASS | `phase6-hardening.test.ts` — two cases |
| `stop()` aborts/awaits in-flight sync before close; reset is user-scoped; 20-page cap reports partial status | PASS | `phase6-hardening.test.ts` — three cases |
| Token persisted only via OS safeStorage; fails closed when unavailable | PASS | `phase6-secure-store.test.ts` — 3 cases |
| Full packaged GUI first-launch/login/create/restart/offline/reconnect/sync sequence | BLOCKED | Requires running `DESKTOP_WEB_URL` web server + API + database and interactive GUI. Local unit/integration tests cover the underlying logic, not the packaged end-to-end sequence. |

### Packaging and deployment readiness

| Scenario | Status | Evidence |
| --- | --- | --- |
| SARF x64 NSIS installer builds from a clean icon state | PASS | `npm run dist:win -w @disbursement/desktop`, exit 0; `apps/desktop/dist-installer/SARF-Setup-x64.exe` (~105 MB, unsigned) |
| Silent install and silent uninstall in isolated directory | PASS | NSIS `/S /D=…` exit 0; `/S` uninstall exit 0; installed files removed |
| Packaged native SQLite module executes a real query under packaged Electron runtime | PASS | `ELECTRON_RUN_AS_NODE=1` with packaged `SARF.exe`: Electron 36.9.5, ABI 135, SQLite 3.54.1, table create/insert/select succeeded |
| Packaged app launches and initializes local schema | PASS | Isolated user-data-dir launch stayed alive; created 14 SQLite tables and applied migration `001_init_offline` |
| Installer upgrade preserving a real previous release's DB/token/outbox | BLOCKED | No prior production build available; defensive one-time legacy-profile copy implemented but not exercised against a real upgrade |
| Code signing and publishing | BLOCKED | No certificate or publishing authorization supplied; installer explicitly unsigned |
| Vercel web and API local builds | PASS | `build:web:vercel` and `build:api:vercel` both exit 0 |
| Vercel deployment, env configuration, proxy trust, cold starts, DB pooling on Wasmer | BLOCKED | No deployment authorized; checklist in `docs/VERCEL.md` |

## Summary

- Locally executable tests: **99/99 PASS** (69 API + 30 desktop), full typecheck PASS, both Vercel-style builds PASS, handover SQL checks PASS on two clean databases, installer build/install/uninstall/native-load/launch PASS.
- **No FAIL** was observed in any executed check.
- External targets remain **BLOCKED** rather than PASS: real Wasmer endpoint, real Vercel deployment, real admin bootstrap with a user-supplied temporary password, full packaged GUI data-integrity sequence, installer upgrade from a real prior release, code signing, WAL/PITR and production cutover, and multi-instance shared rate limiting.
