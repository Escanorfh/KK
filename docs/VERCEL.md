# Vercel deployment readiness (Phase 7)

## Status: PARTIAL — source and builds verified locally; no deployment performed

Two Vercel projects are required. No push, project creation, environment configuration or deployment was performed by this agent. The API serverless entry point and web build were prepared and built locally; all production checks in the validation checklist remain **BLOCKED** until the user deploys and supplies results.

## Project configuration

| Setting | Web project | API project |
| --- | --- | --- |
| Repository | `https://github.com/Escanorh/SARF` (existing history) | same |
| Root Directory | `apps/web` | `apps/api` |
| Framework Preset | Next.js | Other |
| Node.js version | 22.x (`engines: >=20`) | 22.x |
| Install Command | `npm ci --prefix ../..` | `npm ci --prefix ../..` |
| Build Command | `npm --prefix ../.. run build:web:vercel` | `npm --prefix ../.. run build:api:vercel` |
| Output Directory | `.next` (project default) | none |
| Serverless entry | n/a | `api/[[...path]].ts` (catch-all preserves `/api/*` paths) |

Why the prefixed commands: the workspace packages under `packages/*` publish only `dist/` artifacts. Building them first is required on a fresh Vercel checkout. The prefixed install runs `npm ci` at the repository root so npm workspaces are linked; the prefixed build compiles the shared packages, then the selected app. `apps/api/api/index.ts` is retained; `apps/api/api/[[...path]].ts` was added as an additive catch-all so Express receives the original request URL instead of a rewritten function path. `apps/api/vercel.json` only declares `"framework": null`.

**Function timeout:** not set in source. Choose the largest `maxDuration` allowed by the Vercel plan before deploying Excel import workloads; verify the actual value after deployment. The API has a 5s PostgreSQL statement timeout from `packages/database/src/client.ts`.

## Environment variables (derived from source only)

No values are included here. Configure them in the corresponding Vercel project settings. Variables marked *one-time* are needed only when running the bootstrap script.

### API project

| Name | Purpose | Required | Expected format | Source |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | Runtime mode; enables secure cookies in production | Yes in production, default `development` | `production` | `apps/api/src/config/env.ts` |
| `DATABASE_URL` | PostgreSQL connection string for Wasmer | Yes | `postgresql://…` (never committed) | `packages/database/src/client.ts` |
| `DATABASE_SSL` | Enable TLS for PostgreSQL | Yes | `true` / `false` | `packages/database/src/client.ts` |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Verify database TLS certificate | Yes | `true` / `false` | `packages/database/src/client.ts` |
| `DATABASE_POOL_MAX` | Per-instance pool size, 1–20 | Yes (bounded default 5) | integer 1–20 | `packages/database/src/client.ts` |
| `CORS_ORIGIN` | Exact allowed web origin(s) for credentialed requests | Yes | URL, comma-separated if multiple | `apps/api/src/config/env.ts`, `apps/api/src/app.ts` |
| `CSRF_ALLOWED_ORIGINS` | Additional first-party origins for cookie-auth mutations | No | comma-separated URLs | `apps/api/src/config/env.ts`, `apps/api/src/middleware/csrf.ts` |
| `TRUST_PROXY` | Trust Vercel's proxy for IP/rate-limit behavior | Yes behind Vercel | `true` / `false` | `apps/api/src/app.ts` |
| `AUTH_SESSION_TTL_HOURS` | Session lifetime | Yes (default 12) | positive integer | `apps/api/src/config/env.ts`, `apps/api/src/routes/auth.routes.ts` |
| `AUTH_COOKIE_NAME` | Session cookie name | Yes (default `ds_session`) | non-empty string | `apps/api/src/config/env.ts`, auth middleware/routes |
| `AUTH_COOKIE_SECURE` | Force Secure cookie; defaults to `NODE_ENV=production` | No | `true` / `false` | `apps/api/src/config/env.ts` |
| `AUTH_COOKIE_SAME_SITE` | Cookie SameSite policy | Yes (default `lax`) | `lax` / `strict` / `none` | `apps/api/src/config/env.ts`, `apps/api/src/routes/auth.routes.ts` |
| `AUTH_COOKIE_DOMAIN` | Cookie domain for cross-subdomain setups | No | hostname | `apps/api/src/routes/auth.routes.ts` |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | Login throttling window | Yes (default 900000) | positive integer (ms) | `apps/api/src/config/env.ts`, `apps/api/src/routes/auth.routes.ts` |
| `LOGIN_RATE_LIMIT_MAX` | Login attempts per window | Yes (default 10) | positive integer | `apps/api/src/config/env.ts`, `apps/api/src/routes/auth.routes.ts` |
| `ADMIN_BOOTSTRAP_USERNAME` | Initial administrator username | One-time | string | `apps/api/src/services/bootstrap.ts` |
| `ADMIN_BOOTSTRAP_PASSWORD` | Temporary administrator password, hashed on creation | One-time | string, supplied only in the deployment environment | `apps/api/src/services/bootstrap.ts` |
| `ADMIN_BOOTSTRAP_DISPLAY_NAME` | Administrator display name | No (default `Administrator`) | string | `apps/api/src/services/bootstrap.ts` |

`API_PORT` is read only by `apps/api/src/server.ts` for local `node dist/server.js` execution; it is **not** used by the serverless handler and should not be set in Vercel.

### Web project

| Name | Purpose | Required | Expected format | Source |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Browser-visible API base URL | Yes | exact HTTPS API origin, no trailing slash needed | `apps/web/lib/api.ts` |

`NEXT_PUBLIC_API_URL` is public by design and must never contain a secret. Do not add any `DATABASE_URL`, token or bootstrap credential under a `NEXT_PUBLIC_` name.

### Not used by current source

The template `.env.example` still contains legacy names `APP_NAME`, `API_BASE_URL`, `NEXT_PUBLIC_APP_ENV`, `SYNC_API_URL` and `SYNC_POLL_INTERVAL_MS`. A repository-wide source scan found **no reads** of these names. They are not part of the production checklist. Desktop-only variables (`DESKTOP_WEB_URL`, `DESKTOP_API_URL`) are read by Electron packaging/runtime, not by Vercel.

### Cross-origin cookie requirements

If web and API are on different origins, set `AUTH_COOKIE_SECURE=true`, `AUTH_COOKIE_SAME_SITE=none`, `CORS_ORIGIN` to the exact web origin, and use HTTPS everywhere. `TRUST_PROXY=true` is required for correct secure-cookie and rate-limit behavior behind Vercel.

## Deployment validation checklist (user performs after deployment)

| Check | How to verify | Status |
| --- | --- | --- |
| Both projects build | `npm --prefix ../.. run build:web:vercel` and `npm --prefix ../.. run build:api:vercel` | PASS locally; BLOCKED on Vercel |
| Web availability | `GET /` on the web deployment returns the login page | BLOCKED |
| API health | `GET /api/health` → 200; `GET /api/health/db` → 200 | BLOCKED |
| Login | POST `/api/auth/login` with the bootstrap credentials; response has session cookie and `password_change_required=true` | BLOCKED (real admin credentials only) |
| Forced password change | Business route returns `403 PASSWORD_CHANGE_REQUIRED`; POST `/api/auth/change-password` succeeds; business route then works | PASS locally via API tests; BLOCKED on Vercel |
| Authenticated API request | `/api/auth/me` and one permitted module endpoint with the session cookie | BLOCKED |
| CSRF | Cross-origin cookie POST rejected with `CSRF_FORBIDDEN`; same-origin POST accepted | PASS locally; BLOCKED on Vercel |
| CORS | Only configured web origin allowed with credentials | BLOCKED |
| Cookie behavior | Secure, HttpOnly, SameSite and Domain observed in browser devtools | PASS in local tests (HTTP mode); BLOCKED in production |
| Database connectivity / pooling | Health/db check and repeated authenticated calls across invocations; observe Wasmer connection count | BLOCKED |
| Request limits | JSON body >1MB rejected; Excel file >5MB rejected with `FILE_TOO_LARGE` | PASS locally; BLOCKED on Vercel |
| Cold starts | First request after idle succeeds within the chosen function timeout | BLOCKED |
| Multi-user isolation | Two accounts cannot read/modify each other's permits/reports/audit/import history | PASS locally; BLOCKED on Vercel |
| Rate limiting | Shared behavior across instances | BLOCKED — in-memory limiter is per-instance (open Phase 6 issue) |

Do not mark any BLOCKED item PASS until it has been executed against the real deployment with evidence.

## GitHub push — COMPLETED

The full repository history was pushed by explicit user request. The target repo is `https://github.com/Escanorfh/SARF.git`; the earlier `Escanorh` URL was verified to not exist. The local `master` branch was renamed to `main` and `origin/main` now matches local `HEAD`.

```bash
cd D:\work\sarf
git remote add origin https://github.com/Escanorfh/SARF.git
git branch -M main
git push -u origin main
```

`git init` and a synthetic "first commit" were intentionally not used: the repository already contained the full Phase 1–7 history, which was preserved. For a new clone elsewhere:

```bash
git clone https://github.com/Escanorfh/SARF.git
cd SARF
```

## Remaining Vercel limitations

- No deployment was created; no production environment values were configured or verified.
- Multi-instance rate limiting still uses in-memory `express-rate-limit` and needs a shared store for production scale.
- Connection pooling is per serverless instance; confirm Wasmer limits and add an external pooler if required.
- Function timeout must be confirmed against the chosen Vercel plan.
