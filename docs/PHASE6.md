# Phase 6 — Production Hardening & Deployment Readiness

## Scope and baseline

- Repository: `D:\work\sarf`
- Branch: `master`
- Accepted baseline: `aa4652e963b5d386b9497f2d34587390a18999cc`
- Phase 6 is local hardening and verification only. No push, Vercel deployment, hosting change, production database access, signing, publishing, or secret exposure was performed.
- Phases 1–5 were not redesigned. Excel Template v1, permit-number non-uniqueness, overwrite/import behavior, audit history, soft delete, optimistic concurrency, and per-operation idempotency remain unchanged.

## Execution plan

1. Verify branch, HEAD and clean working tree before changes.
2. Inventory environment, configuration presence and dependency posture.
3. Complete read-only security, DB/serverless, Electron Windows and sync/performance audits.
4. Implement confirmed, safe local fixes with regression tests.
5. Add bounded local performance/concurrency measurements.
6. Update documentation and production checklist.
7. Run full verification, review diff, and commit only if all achievable criteria pass.

---

## Security

### Confirmed findings and disposition

| Severity | Finding | Disposition |
| --- | --- | --- |
| High | Cookie-authenticated state-changing API requests had no CSRF/origin defense. | Fixed with same-origin/`Sec-Fetch-Site` checks for cookie auth; Bearer clients remain supported. Regression tests added. |
| High | Electron renderer had no navigation/window-open/permission restrictions around the privileged preload bridge. | Fixed with deny-by-default navigation/open/permission handlers and an expected-origin allowlist. |
| High | Concurrent duplicate sync pushes could overwrite a committed idempotency result with `failed`/`conflict`. | Fixed with atomic idempotency claim; losers return the stored winner result and never overwrite it. |
| High | Sync pull returned all users' changes after device authentication. | Fixed by scoping the change feed to the authenticated user/device. |
| High | REST permits, audit, Excel import history/export and reports were not owner-scoped. | Fixed by passing the authenticated user into repository/service queries. |
| High | Local desktop Excel export/history/reports were not scoped to the active user. | Fixed by enforcing `getCurrentUserId()` and user filters in local SQLite queries. |
| High | Local edit/delete could mutate or remove an in-flight `processing` outbox operation, silently losing the newer local change. | Fixed by treating processing operations as immutable and preserving them for retry. |
| Medium | Login rate limiter is in memory only. | Documented serverless limitation. No shared store was introduced because no compatible configured service exists and no unapproved hosting dependency may be added. |
| Medium | No fine-grained RBAC; all authenticated users share the same capability set. | Documented as a product/authorization decision outside Phase 6. Owner scoping was added without inventing roles. |
| Medium | Electron `safeStorage` fallback persisted a reversible base64 token. | Changed to fail closed instead of persisting a bearer-recoverable token. |
| Low | Login response includes a raw token for Electron secure storage. | Retained intentionally for desktop bootstrap; web clients use the HTTP-only cookie. Documented exposure surface. |
| Low | `/api/health/db` is unauthenticated. | Retained for deployment probes; it returns no secrets. Documented as an operational reconnaissance consideration. |
| Low / supply chain | `npm audit` reports 1 runtime advisory and 6 total advisories after safe overrides. | Documented; safe-compatible overrides applied. Major-version upgrades are not applied without explicit approval. |

### Verified controls

- bcryptjs password hashing, cost 12.
- 32-byte random session tokens; only SHA-256 hashes stored in PostgreSQL.
- HTTP-only cookies with production `Secure`, configurable `SameSite`, path `/`; Bearer tokens accepted for desktop/testing.
- Explicit CORS origins with credentials; no wildcard reflection in code.
- SQL values are parameterized; dynamic table names use allowlists.
- Zod validation on API inputs; UUID validation on path parameters.
- 1 MB JSON body cap and 5 MB Excel upload cap with `.xlsx` extension/MIME/ZIP signature checks.
- Formula-injection-safe Excel export on API and desktop paths.
- Generic 500 responses; no stack traces or secret values returned.
- `contextIsolation=true`, `nodeIntegration=false`, `sandbox=true`; narrow preload IPC surface; no arbitrary SQL IPC.
- No `NEXT_PUBLIC_*` secret values found in source or build configuration.

### Remaining security risks

- Multi-instance serverless login throttling requires a shared store.
- Role-based authorization is not implemented.
- Runtime dependency advisories requiring major-version upgrades remain open.
- Vercel/Wasmer production configuration cannot be verified without deployment access and credentials.

---

## Database and Wasmer

### Local connection handling

- `DATABASE_URL` is mandatory; missing configuration fails fast.
- `DATABASE_POOL_MAX` accepts `1–20` (default `5`) to bound per-instance connections.
- Pool uses `connectionTimeoutMillis=5000`, `idleTimeoutMillis=30000`, `maxLifetimeSeconds=1800` and `statement_timeout=5000`.
- `withTransaction` preserves the original error when rollback fails; no rollback is attempted after a failed commit.
- Migrations are ordered lexicographically, tracked transactionally in `schema_migrations`, and serialized with a PostgreSQL session-level advisory lock.
- New additive migration `005_hardening.sql` adds live/partial indexes, audit/import indexes, a safer `import_operations.device_id` FK delete rule, and an idempotent default requesting-entity guard. Migrations 001–004 were not edited.
- Bootstrap now ensures the default requesting entity exists after the first admin is created, correcting the historical fresh-database seed dependency without changing the name or business meaning.

### Wasmer verification status

**Not verified.** No `.env` file was present and none of the following configuration names were set in the environment:

- `DATABASE_URL`
- `DATABASE_SSL`
- `DATABASE_SSL_REJECT_UNAUTHORIZED`
- `DATABASE_POOL_MAX`
- `ADMIN_BOOTSTRAP_USERNAME`
- `ADMIN_BOOTSTRAP_PASSWORD`
- `CORS_ORIGIN`
- `TRUST_PROXY`
- `AUTH_COOKIE_SECURE`
- `AUTH_COOKIE_SAME_SITE`
- `AUTH_COOKIE_DOMAIN`
- `NODE_ENV`

`AUTH_SESSION_SECRET` was previously documented but is not read by the application; it was removed from configuration templates and must not be treated as a required secret. Sessions rely on random tokens with hashed storage.

No Wasmer connection, identity check, PostgreSQL version check, TLS negotiation, migration-state check, or read-only diagnostic was performed. No production data was accessed or modified.

### Backup and restore strategy (documentation only; not tested here)

Recommended production approach:

1. Frequency: continuous WAL archiving plus a daily base backup; for lower-volume deployments, at least daily logical dumps with point-in-time WAL retention.
2. Retention: keep at least 7 daily and 4 weekly dumps, plus WAL needed for the chosen recovery window. Adjust to organizational policy.
3. Integrity: for each dump, verify file checksum, restore into an isolated PostgreSQL instance, run `runMigrations`, and execute read-only row-count/reference-integrity checks.
4. Restore: restore base backup into an isolated instance first, replay WAL to the desired recovery point, verify integrity, then cut over only after approval. Never test restores against a production endpoint.
5. Migration recovery: because migrations are transactional and filename-tracked, a failed migration should leave no filename row and no partial DDL. Restore from backup, then re-run `npm run db:migrate -w @disbursement/api` against the isolated restored instance.
6. Verification after restore: confirm `schema_migrations`, foreign keys, permit/item counts, soft-delete tombstones, sync sequences, idempotency records, import history, and audit history.

No backup or restore was executed in this phase; this section is a procedure, not a test claim.

---

## Vercel serverless readiness

- Express handler export: `apps/api/api/index.ts` defaults to the Express app, compatible with a Vercel function handler.
- Deployment must set the API Vercel Project Root to `apps/api` (the handler lives at `apps/api/api/index.ts`). No root `api/` directory or `vercel.json` exists.
- No persistent background workers, WebSocket dependency, in-memory durable queues, or local filesystem persistence in the API runtime.
- Excel parsing is in-memory with a 5 MB upload cap; bounded sync push (100 ops), pull (200 rows/page), export (10,000 rows) and JSON body (1 MB).
- `pg.Pool` is a warm-instance singleton; aggregate connections across instances must be considered with the provider's connection limits or a pooler.
- Login rate limiting is per-instance only.
- `GET /api/health` and `GET /api/health/db` exist; `/api/health/db` performs a live DB query.
- Actual Vercel project settings, function timeouts, cold-start behavior, proxy trust, CORS/cookies in production, and Wasmer connectivity remain **unverified** because deployment is forbidden.

---

## Electron Windows

### Environment and build verification

- Node `v22.19.0`, npm `10.9.3`, Electron `36.9.5` installed locally.
- `better-sqlite3@13.2.0` loads at the Node level with SQLite `3.54.1` and ships N-API 10 Windows x64 prebuilds.
- No `electron-builder`, Forge, NSIS/WiX config, `vcvarsall.bat`, or `makensis` is available. No installer was built, signed, or published.
- Packaged-application native-module compatibility and GUI runtime tests were **not performed**.

### Hardening implemented

- Explicit navigation/open/permission restrictions around the privileged preload bridge.
- User-scoped local export/history/reports and logout clearing local session scope while preserving outbox data.
- Processing outbox operations are immutable until retry resolution.
- Secure token fallback fails closed instead of writing a reversible bearer token.
- Sync stop aborts/awaits in-flight work before database close; partial pull batches report partial status rather than false success.
- Reference cache applies newer `sync_seq` only.

### Required before real Windows release

1. Add/pin a supported builder configuration (`appId`, `productName`, Windows x64 NSIS target, native prebuild inclusion).
2. Build an unpacked Windows app and launch it with local API/web services.
3. Verify standalone packaged UI loading, `%APPDATA%` SQLite path, DPAPI-token storage, first launch/login/create/restart/persistence/offline create/reconnect/sync/restart/data integrity.
4. Verify native module loading inside packaged Electron and rebuild only if required by the chosen ABI strategy.
5. Test installer upgrade over a previous version and confirm userData database/token/outbox preservation.
6. Sign only in a properly provisioned environment; never from this sandbox.

---

## Offline and synchronization

### Invariants and coverage

- No silent operation loss: in-flight `processing` operations cannot be overwritten or deleted; regression tests cover edit/delete during in-flight push.
- No duplicate committed operation: atomic idempotency claim plus unique constraint; concurrent duplicate tests assert one committed change and stored `succeeded` result.
- No cross-account leakage: server pull feed, REST endpoints, and local export/report paths are user-scoped; regression tests cover cross-user access.
- No silent conflict overwrite: conflicts remain recorded; pull-apply is atomic and cursor advances only after successful local application.
- Atomic local transactions: permit, items, outbox and import history remain in single SQLite transactions.
- Checkpoints: cursor is advanced only after successful local apply; truncated pull batches report partial status.
- Reference cache: stale `sync_seq` values no longer overwrite newer cached rows.

### Recovery procedures

- Pending operations survive restart; startup recovery resets only the current user's interrupted `processing` operations to `pending`.
- Network loss or lost response after commit is recovered by idempotent retry with the same key.
- Partial batch success is recovered by retrying unapplied operations; committed operations return their stored result.
- Conflicts require explicit keep-server or reapply-local resolution; local snapshots are preserved.
- Account switching preserves each user's outbox and local data; active-user scope is enforced on reads.

---

## Performance

A reproducible local harness is provided in `apps/api/tests/phase6-performance.test.ts`. It seeds 1,000 permits and 1,000 items into the isolated local PostgreSQL database and measures bounded permit list, report, Excel export and sync pull requests, plus eight simultaneous permit creates. Exact commands, measured values and limitations are recorded in the final verification matrix.

These are small local measurements only. They do not establish production-scale latency, throughput, Vercel cold-start behavior, or Wasmer connection-pool adequacy.

---

## Dependencies

- `npm audit`: 6 total advisories (2 critical, 3 high, 1 moderate), reduced from 10.
- `npm audit --omit=dev`: 1 runtime advisory (`zod`, high), reduced from 5.
- Applied safe root overrides: `postcss` → `8.5.34` removes the vulnerable nested `next@15.5.29 → postcss@8.4.31` without upgrading Next; `uuid` → `11.1.1` is compatible with `exceljs@4.4.0`'s CommonJS `require('uuid')` usage and avoids npm's suggested downgrade to `exceljs@3.4.0`.
- Critical: `vitest`/`tinypool` — development-only; fix requires Vitest 5 major upgrade.
- High: `electron` and transitive `extract-zip` — fix requires Electron 45 major upgrade and rebuild verification. `extract-zip@2.0.1` is the latest release and has no fixed version, so it is deferred with the Windows installer/native-module step.
- High: `zod` — fix requires Zod 4 major migration across validation/API/web.
- Moderate: `@vitest/mocker` — fix follows the Vitest 5 major upgrade.
- Applied safe hygiene: moved `@types/multer` to devDependencies, removed duplicate conflicting `@types/better-sqlite3`, aligned `@types/express` to 4.x for Express 4 runtime, and added the two safe overrides above.
- No blanket force upgrades or unapproved major-version breaking changes were applied.

---

## Verification Matrix

Environment: Node `v22.19.0`, npm `10.9.3`, Electron `36.9.5`, `better-sqlite3@13.2.0` / SQLite `3.54.1`, Next.js `15.5.29`, isolated local PostgreSQL at `127.0.0.1:55433`. No production/Wasmer endpoint was contacted.

| Command | Result | Notes |
| --- | --- | --- |
| Baseline gate: branch `master`, HEAD `aa4652e963b5d386b9497f2d34587390a18999cc`, `git status --porcelain=v1` empty | PASS | Verified before any changes. |
| `npm run build -w @disbursement/validation` | PASS | Rebuilds `dist` after validation schema change; required before typecheck. |
| `npm run typecheck` | PASS | All 7 workspaces (api, desktop, web, contracts, database, shared, validation). |
| `npm run build` | PASS | All workspaces; Next.js 15.5.29 compiled, 13 static pages generated, `/import` and `/reports` routes present. |
| `npm test` | PASS | API: 10 files / 63 tests passed. Desktop: 4 files / 30 tests passed. |
| API phase5 forced-rollback stderr (`Unhandled API error ... P0001`, `reject_fail_item()`) | EXPECTED | Intentional failure-injection test; the test passes. Not a test failure. |
| `npx vitest run tests/phase6-performance.test.ts` (in `apps/api`) | PASS | 1 file / 2 tests passed; measurements below. |
| Override resolution | PASS | `uuid` 11.1.1, root `postcss` 8.5.34, no `next/node_modules/postcss`; optional platform entries preserved (116 platform packages including `fsevents` and win32 SWC). |
| `npm audit --json` | RECORDED | 6 total: 0 info, 0 low, 1 moderate, 3 high, 2 critical. Reduced from 10 by safe `postcss`/`uuid` overrides; no auto-fix or major upgrade applied. |
| `npm audit --omit=dev --json` | RECORDED | 1 runtime: 0 critical, 1 high (`zod`), 0 moderate. Reduced from 5; remaining major upgrades pending approval. |
| `npm ls --depth=0 --offline` | PASS with known notes | No `invalid`, `missing` or unmet dependencies. Two pre-existing extraneous packages remain in `node_modules` (`@emnapi/runtime@1.11.3`, `@img/sharp-wasm32@0.35.6`); not introduced by this change and not tracked. |
| Source + `apps/web/.next` secret scan | PASS | Only `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_APP_ENV` public vars in source; no `DATABASE_URL`, bootstrap password, cookie secret or connection string in built bundles. |

Performance measurements (1,000 permits + 1,000 items, isolated local PostgreSQL, `node v22.19.0`; single local run, not production-scale):

| Metric | Value |
| --- | --- |
| Permit list (limit 50, 5 samples) | samples `27.46, 22.75, 21.17, 21.57, 19.61` ms; p50 `21.57` ms; p95 `27.46` ms |
| Report (`GET /api/reports/permits`) | `27.99` ms |
| Excel export (`GET /api/excel/export/permits`) | `275.13` ms |
| Sync pull (limit 100) | `19.15` ms |
| 8 simultaneous creates | 8/8 HTTP 201, total count `1008` — no lost writes |

Explicitly **not** verified (no PASS claim): Wasmer connectivity/TLS/version/migration state/read-only diagnostics; Vercel project settings, function timeout, proxy trust, production CORS/cookies and cold starts; Windows x64 installer build and packaged-app GUI/native-module runtime; backup/restore drill; multi-instance shared rate limiting; runtime dependency major upgrades.

---

## Production readiness checklist

- [x] Security audit completed and findings classified.
- [x] Confirmed local critical/high defects fixed with regression tests.
- [x] Database timeouts, pool bounds, rollback and migration concurrency hardened locally.
- [x] Vercel-compatible handler and bounded-request review completed locally.
- [x] Electron IPC/renderer/navigation and local data scoping hardened.
- [x] Offline/sync invariants covered by regression tests.
- [x] Reproducible local performance harness added.
- [x] Documentation updated.
- [x] Safe-compatible dependency overrides applied and re-audited.
- [ ] Wasmer connection/TLS/migration state verified from deployment environment.
- [ ] Vercel project settings/function timeout/CORS/cookie behavior verified in a real deployment.
- [ ] Windows x64 installer build, packaged native-module load and GUI runtime sequence verified.
- [ ] Backup/restore procedure executed against an isolated restored copy.
- [ ] Shared rate-limit store selected and configured if multi-instance production throttling is required.
- [ ] Dependency major upgrades approved, migrated and re-audited.

## Remaining Blockers

1. **Wasmer / central DB** — no `DATABASE_URL` or credentials in the environment; connection, TLS, version, migration state and read-only diagnostics cannot be run. No production data was touched.
2. **Vercel** — deployment is forbidden; project root (`apps/api`), function timeout, proxy trust, CORS/cookie behavior in production and cold starts remain unverified.
3. **Electron Windows** — no builder/NSIS/WiX toolchain present; installer build, packaged native-module load and GUI runtime sequence remain unverified. No signing or publishing performed.
4. **Backup/restore** — documented only; no drill executed.
5. **Rate limiting** — in-memory only; a shared store is required for multi-instance serverless throttling.
6. **Dependencies** — safe overrides reduced advisories from 10 total / 5 runtime to 6 total / 1 runtime (`zod` high). Remaining fixes require major upgrades (`zod` 4, `vitest` 5, `electron` 45) and explicit approval; `extract-zip` has no fixed release and is deferred with the Windows step.

None of these skipped external checks are reported as PASS. Local, achievable hardening and its regression tests are complete.
