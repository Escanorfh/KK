# Deployment (Phase 6 hardening notes)

Phase 7 Vercel project roots, build commands, the source-derived environment-variable checklist and the deployment validation checklist are in [VERCEL.md](VERCEL.md). This file keeps the earlier hardening findings.

## Status
No deployment performed. No Wasmer credentials configured. Wasmer PostgreSQL connectivity **not verified**. Phase 6 local hardening, regression tests and documentation are recorded in [PHASE6.md](PHASE6.md). A Windows x64 NSIS installer was built locally and packaged SQLite/GUI smoke checks passed; full release-sequence and signing checks remain open. A read-only connection verifier is prepared and dry-run against an isolated local database, but has not been run against Wasmer.

## Targets
- Web: Vercel (Next.js)
- API: Vercel Serverless Functions (Express handler)
- Central DB: PostgreSQL on Wasmer
- Desktop: Electron Windows installer (later)

## Vercel Compatibility Findings
- Express app exported as default handler from `apps/api/api/index.ts` (`export default app`) - compatible with Vercel function invocation pattern.
- No in-memory session store: sessions stored in PostgreSQL (`sessions` table, token hash only).
- No persistent background workers or process-level queues. Sync uses bounded HTTP push/pull endpoints.
- Excel files are parsed in memory with a 5MB cap; nothing is written to the serverless filesystem.
- Rate limiting uses in-memory `express-rate-limit` - **per-instance only** in serverless; acceptable for current phase, move to shared store for production scale.
- PostgreSQL connection pooling uses `pg.Pool` with configurable `DATABASE_POOL_MAX` (default 5, allowed range 1-20), plus bounded connection/idle/lifetime and 5s statement timeout. In serverless, keep the pool small; consider an external pooler if Wasmer/Vercel connection limits require it.
- `TRUST_PROXY=true` should be set in production behind Vercel proxy for correct IP/rate-limit behavior.

## Wasmer PostgreSQL Connectivity Findings
- **Not verified.** No Wasmer DATABASE_URL/credentials were provided in this environment.
- Local isolated PostgreSQL 18 test cluster was used for migration and integration test verification.
- Before production deployment, verify: TLS requirements, connection limits, pooler compatibility, network access from Vercel, and SSL certificate behavior (`DATABASE_SSL`, `DATABASE_SSL_REJECT_UNAUTHORIZED`).

### Read-only connection verifier (prepared, not yet run against Wasmer)
`apps/api/src/scripts/verify-wasmer.ts` is available via `npm run db:verify-wasmer -w @disbursement/api`. It is intended to be run from the deployment environment once the Wasmer `DATABASE_URL` is supplied there:

- Reads `DATABASE_URL` / `DATABASE_SSL` / `DATABASE_SSL_REJECT_UNAUTHORIZED` / `DATABASE_POOL_MAX` through the application's own `getDatabaseConfig`, so it exercises the same settings the API will use.
- Validates URL shape, TLS settings and pool bounds; prints only protocol, host, port, database name and server identity. It never prints credentials, the full connection string, or query-string parameters.
- Opens one pooled connection and runs all database checks inside `BEGIN READ ONLY ... ROLLBACK`. It does not run migrations, create objects, or modify data.
- Checks PostgreSQL version/identity, negotiated TLS (`pg_stat_ssl`), migration filenames in `schema_migrations`, all 14 required tables, `SELECT`/`INSERT`/`UPDATE`/`DELETE` privileges on present tables, and read-only row counts.
- Exit code is `1` on any `FAIL` and `0` otherwise; `WARN` is used for conditions that are acceptable locally but should be revisited in production (for example TLS disabled). Missing/invalid `DATABASE_URL` fails without exposing its contents.

Local dry-run result: `9` checks, `0` failed, `2` expected warnings (TLS disabled locally) against `disbursement_test` on `127.0.0.1:55433`. A before/after database digest was unchanged, confirming the verifier performed no writes. This does **not** constitute Wasmer verification.

## Required Env Vars (API project)
- `DATABASE_URL` (secret)
- `DATABASE_SSL` (`true`/`false`)
- `DATABASE_SSL_REJECT_UNAUTHORIZED` (`true`/`false`)
- `DATABASE_POOL_MAX`
- `AUTH_SESSION_TTL_HOURS`
- `AUTH_COOKIE_NAME`
- `AUTH_COOKIE_SECURE`
- `AUTH_COOKIE_SAME_SITE` (`lax`/`strict`/`none`)
- `AUTH_COOKIE_DOMAIN` (if needed)
- `CORS_ORIGIN` (web origin, comma-separated if needed)
- `CSRF_ALLOWED_ORIGINS` (optional additional first-party origins for cookie-auth mutations)
- `TRUST_PROXY=true`
- `LOGIN_RATE_LIMIT_WINDOW_MS`
- `LOGIN_RATE_LIMIT_MAX`
- `NODE_ENV=production`

## Required Env Vars (Web project)
- `NEXT_PUBLIC_API_URL` (public)

`NEXT_PUBLIC_APP_ENV`, `APP_NAME`, `API_BASE_URL`, `SYNC_API_URL` and `SYNC_POLL_INTERVAL_MS` appear in the legacy `.env.example` but are not read by current source; see [VERCEL.md](VERCEL.md).

## Cross-Origin Cookie Note
If web and API are on different origins/projects, set:
- `AUTH_COOKIE_SECURE=true`
- `AUTH_COOKIE_SAME_SITE=none`
- `CORS_ORIGIN` to exact web origin
- Ensure HTTPS

## Initial administrator bootstrap
- Supply `ADMIN_BOOTSTRAP_USERNAME`, `ADMIN_BOOTSTRAP_PASSWORD` (temporary) and optional `ADMIN_BOOTSTRAP_DISPLAY_NAME` **only in the API deployment environment**. Never put the password in Git, SQL, logs or documentation.
- After migrations, run `npm run db:bootstrap-admin -w @disbursement/api`. It hashes the password with bcrypt, is idempotent, and never resets or overwrites an existing account.
- Bootstrap-created accounts have `users.password_change_required = TRUE`. Every business endpoint then returns `403 PASSWORD_CHANGE_REQUIRED` until `POST /api/auth/change-password` succeeds. `/api/auth/me`, `/api/auth/logout` and `/api/auth/change-password` remain reachable so the flow can finish.
- The web app redirects a flagged account to `/change-password`. New passwords must be at least 8 characters and contain a letter and a digit; confirmation must match. A successful change clears the flag, revokes other active sessions for that account, and writes an audit event without any password value.
- The temporary bootstrap credential is a one-time provisioning input, not a permanent default password. Remove or rotate it in the deployment environment after successful bootstrap.

## Desktop / Sync / Excel Deployment Notes
- Run migrations `001_init_auth.sql`, `002_business_core.sql`, `003_sync.sql`, `004_imports.sql`, `005_hardening.sql`, `006_password_change_required.sql`, and `007_text_fields.sql` before enabling desktop sync and Excel endpoints.
- Electron desktop uses `DESKTOP_WEB_URL` (dev) / packaged app URL and `NEXT_PUBLIC_API_URL`/`DESKTOP_API_URL` for API base. No secrets should be placed in web public env vars.
- `better-sqlite3` is a native module; target build/packaging environment must rebuild it for Electron as needed. ExcelJS is pure JS and needs no native rebuild.
- Desktop login requires connectivity to obtain session token; after session is cached, local create/edit/delete and Excel import/export work offline and sync later.
- Offline reference-data administration is not available; imported references must already exist in the local cache.

## Deployment Checklist (when ready)
- [x] Isolated PostgreSQL migrations 001-007 verified
- [x] Read-only connection verifier implemented and dry-run locally
- [ ] Wasmer connection verified from deployment environment with the read-only verifier
- [ ] Env vars configured in Vercel
- [ ] `GET /api/health` returns 200
- [ ] `GET /api/health/db` returns 200
- [ ] Auth login/logout/me verified
- [ ] Device register + sync push/pull verified
- [ ] Excel template/preview/commit/history/export verified with a real account
- [ ] Reports verified with filtered data
- [ ] CORS/cookies verified across origins
- [ ] Electron desktop packaging/native module verified on Windows target
- [ ] No secrets in repo
