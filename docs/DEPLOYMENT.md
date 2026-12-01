# Deployment (Phase 6 hardening notes)

## Status
No deployment performed. No credentials configured. Wasmer PostgreSQL connectivity **not verified**. Phase 6 local hardening, regression tests and documentation are recorded in [PHASE6.md](PHASE6.md). Electron packaging/runtime/native-module verification is not complete in this sandbox.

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
- `NEXT_PUBLIC_APP_ENV` (optional)

## Cross-Origin Cookie Note
If web and API are on different origins/projects, set:
- `AUTH_COOKIE_SECURE=true`
- `AUTH_COOKIE_SAME_SITE=none`
- `CORS_ORIGIN` to exact web origin
- Ensure HTTPS

## Desktop / Sync / Excel Deployment Notes
- Run migrations `001_init_auth.sql`, `002_business_core.sql`, `003_sync.sql`, `004_imports.sql`, and `005_hardening.sql` before enabling desktop sync and Excel endpoints.
- Electron desktop uses `DESKTOP_WEB_URL` (dev) / packaged app URL and `NEXT_PUBLIC_API_URL`/`DESKTOP_API_URL` for API base. No secrets should be placed in web public env vars.
- `better-sqlite3` is a native module; target build/packaging environment must rebuild it for Electron as needed. ExcelJS is pure JS and needs no native rebuild.
- Desktop login requires connectivity to obtain session token; after session is cached, local create/edit/delete and Excel import/export work offline and sync later.
- Offline reference-data administration is not available; imported references must already exist in the local cache.

## Deployment Checklist (when ready)
- [ ] Isolated PostgreSQL migrations 001-004 verified
- [ ] Wasmer connection verified from deployment environment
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
