# Deployment (Phase 2)

## Status
No deployment performed. No credentials configured. Wasmer PostgreSQL connectivity **not verified**.

## Targets
- Web: Vercel (Next.js)
- API: Vercel Serverless Functions (Express handler)
- Central DB: PostgreSQL on Wasmer
- Desktop: Electron Windows installer (later)

## Vercel Compatibility Findings
- Express app exported as default handler from `apps/api/api/index.ts` (`export default app`) - compatible with Vercel function invocation pattern.
- No in-memory session store: sessions stored in PostgreSQL (`sessions` table, token hash only).
- No persistent background workers or process-level queues.
- Rate limiting uses in-memory `express-rate-limit` - **per-instance only** in serverless; acceptable for Phase 2, should move to shared store for production scale.
- PostgreSQL connection pooling uses `pg.Pool` with configurable `DATABASE_POOL_MAX` (default 5). In serverless, keep pool small; consider external pooler if Wasmer/Vercel connection limits require it.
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
- `AUTH_SESSION_SECRET` (set strong random secret)
- `AUTH_SESSION_TTL_HOURS`
- `AUTH_COOKIE_NAME`
- `AUTH_COOKIE_SECURE`
- `AUTH_COOKIE_SAME_SITE` (`lax`/`strict`/`none`)
- `AUTH_COOKIE_DOMAIN` (if needed)
- `CORS_ORIGIN` (web origin, comma-separated if needed)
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

## Deployment Checklist (when ready)
- [ ] Isolated PostgreSQL migrations verified
- [ ] Wasmer connection verified from deployment environment
- [ ] Env vars configured in Vercel
- [ ] `GET /api/health` returns 200
- [ ] `GET /api/health/db` returns 200
- [ ] Auth login/logout/me verified
- [ ] CORS/cookies verified across origins
- [ ] No secrets in repo