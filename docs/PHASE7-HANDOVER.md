# Phase 7 — Final production handover

**Date:** 2026-12-01
**Branch:** `master`
**Phase 7 commits:** `8df8ac5` … `1e30658` (run `git log -1` for current HEAD)
**Remote:** none configured — nothing pushed
**Deployment/production access:** none performed by this agent

## 1. What was delivered

| Stage | Result | Commit | Detail |
| --- | --- | --- | --- |
| 1 — Audit | PASS | `8df8ac5` | Repository state verified; Phase 6 baseline `f678b32` confirmed as ancestor; history preserved; no reset/re-init/branch rename/remote. |
| 2 — Database handover | PASS locally / PARTIAL for Wasmer | `406ec0e` | `database/production-handover/` with consolidated fresh-install SQL, exact migration copies, migration-tracking helpers, reference-data seed, read-only verification, backup/restore procedure. Both SQL paths passed all 13 checks on isolated PostgreSQL 18. |
| 3 — Secure bootstrap | PARTIAL locally / BLOCKED for production | `0ae4992` | Additive migration `006_password_change_required.sql`; env-driven idempotent bootstrap; forced first-login password change with API endpoint, middleware restriction, web page, audit event and 6 regression tests. |
| 4 — Vercel readiness | PARTIAL (deployment BLOCKED) | `2e0ab5f` | `docs/VERCEL.md` with project roots, prefixed build commands, source-derived env checklist, deployment validation checklist, catch-all serverless handler and local build verification. |
| 5 — Desktop packaging | PARTIAL (full GUI E2E BLOCKED) | `0e17f26` | SARF identity, 256×256 generated icon, `SARF-Setup-x64.exe`, Electron ABI native rebuild, silent install/uninstall, packaged native SQLite query, packaged app launch/schema creation. Unsigned. |
| 6 — Integration validation | PARTIAL | staged in `docs/PHASE7-INTEGRATION.md` | Full local suite 99/99 PASS, no FAIL; scenario matrix with honest BLOCKED classification. |
| 7 — Final handover | PARTIAL | this document | Exact files, commands, statuses and remaining manual actions. |

All nine commits since the accepted baseline are additive/normal commits. No history was rewritten.

## 2. Files that matter for handover

| Path | Purpose |
| --- | --- |
| `docs/PHASE7.md` | Execution plan and stage-by-stage status. |
| `docs/PHASE7-INTEGRATION.md` | Full scenario matrix with PASS/PARTIAL/BLOCKED classifications. |
| `docs/VERCEL.md` | Vercel project settings, env checklist, validation checklist, user-authorized push commands. |
| `docs/DEPLOYMENT.md` | Earlier Phase 6 hardening findings plus bootstrap and migration notes. |
| `database/production-handover/README.md` | SQL execution order and safety notes. |
| `database/production-handover/001_initial_schema.sql` | Consolidated **fresh-install reference** only. |
| `database/production-handover/ensure_migration_tracking.sql` | Creates `schema_migrations` for the manual raw-SQL path. |
| `database/production-handover/migrations/001…006*.sql` | Exact copies of the incremental migrations. |
| `database/production-handover/record_migrations.sql` | Records filenames after manual raw-SQL migrations succeed. |
| `database/production-handover/bootstrap_reference_data.sql` | Only the approved default requesting entity (`ورشة الموقع`). |
| `database/production-handover/verification.sql` | Read-only structural verification (13 checks). |
| `database/production-handover/backup-restore.md` | Logical backup/restore drill procedure. |
| `database/migrations/006_password_change_required.sql` | Additive forced-password-change column and partial index. |
| `apps/api/src/services/bootstrap.ts` | Env-driven, idempotent admin creation; flags temporary passwords. |
| `apps/api/src/routes/auth.routes.ts` | `POST /api/auth/change-password` with policy checks, session revocation and audit. |
| `apps/api/src/middleware/auth.ts` | `requirePasswordChanged` restriction. |
| `apps/api/api/[[...path]].ts` | Vercel catch-all handler preserving `/api/*` paths. |
| `apps/web/app/change-password/page.tsx` | Minimal first-login password-change page. |
| `apps/desktop/electron-builder.yml` | SARF x64 NSIS identity; unsigned. |
| `apps/desktop/scripts/generate-icon.mjs` | Deterministic 256×256 icon generation (run automatically by `dist:win`). |
| `apps/desktop/electron/main.ts` | App identity and defensive one-time legacy-profile data copy. |

## 3. Verification evidence

| Check | Result |
| --- | --- |
| `npm run typecheck` (all workspaces) | PASS |
| `npm test` — API | 11 files, **69/69 PASS** |
| `npm test` — desktop | 4 files, **30/30 PASS** |
| `npm run build:web:vercel` | PASS |
| `npm run build:api:vercel` | PASS |
| Handover SQL, fresh-install path | 13/13 PASS (14 tables, 17 indexes, 28 FKs, 6 migrations) |
| Handover SQL, incremental raw-SQL path | 13/13 PASS; temporary databases dropped |
| Installer build | PASS — `apps/desktop/dist-installer/SARF-Setup-x64.exe`, ~105 MB, unsigned |
| Silent install / uninstall | PASS (exit 0 both) |
| Packaged native SQLite query | PASS — Electron 36.9.5, ABI 135, SQLite 3.54.1 |
| Packaged app launch and local schema creation | PASS — 14 SQLite tables, migration `001_init_offline` |
| Git diff check and secret scan | PASS — no whitespace errors, no committed secrets, only `.env.example` present |

Detailed scenario coverage is in `docs/PHASE7-INTEGRATION.md`.

## 4. Exact SQL / migration order

**Preferred — application migration runner (handles tracking and locking):**

```bash
cd D:\work\sarf
npm run db:migrate -w @disbursement/api
```

Applies `001_init_auth.sql` … `006_password_change_required.sql` in order, records filenames transactionally in `schema_migrations`, and serializes concurrent runners with an advisory lock.

**Fresh empty database only — consolidated reference:**

1. `database/production-handover/001_initial_schema.sql`
2. `database/production-handover/verification.sql`
3. `database/production-handover/bootstrap_reference_data.sql`

Never run the consolidated file on a database that already used the runner.

**Manual raw-SQL path (only when the runner cannot be used):**

1. `ensure_migration_tracking.sql`
2. `migrations/001_init_auth.sql`
3. `migrations/002_business_core.sql`
4. `migrations/003_sync.sql`
5. `migrations/004_imports.sql`
6. `migrations/005_hardening.sql`
7. `migrations/006_password_change_required.sql`
8. `record_migrations.sql` (after DDL succeeds — never before)
9. `verification.sql`
10. `bootstrap_reference_data.sql` (idempotent; only the default requesting entity)

Do not run `record_migrations.sql` before the migrations: it would falsely mark them complete.

## 5. Initial administrator bootstrap (`farouk`)

The password is a **one-time temporary value supplied by you in the deployment environment**. It is never hardcoded, committed, logged or documented as a value.

1. Set in the API runtime environment only:
   - `ADMIN_BOOTSTRAP_USERNAME=farouk`
   - `ADMIN_BOOTSTRAP_PASSWORD=<temporary value you choose>`
   - `ADMIN_BOOTSTRAP_DISPLAY_NAME=<optional>`
2. After migrations, run:

   ```bash
   npm run db:bootstrap-admin -w @disbursement/api
   ```

   The password is bcrypt-hashed; the script is idempotent and never resets an existing account.
3. Log in with `farouk` and the temporary password. The account has `password_change_required = TRUE`; all business endpoints return `403 PASSWORD_CHANGE_REQUIRED`.
4. Open `/change-password` (web) or call `POST /api/auth/change-password` with `{ "currentPassword": "…", "newPassword": "…", "confirmPassword": "…" }`. New passwords need at least 8 characters, a letter and a digit, must differ from the current one, and confirmation must match.
5. Success clears the flag, keeps the current session, revokes other active sessions for that account, and writes an `auth.password_changed` audit event **without** any password value.
6. Remove or rotate the bootstrap password variable after successful bootstrap.

## 6. Wasmer PostgreSQL requirements

- Provision a PostgreSQL database and obtain a TLS-capable connection string (never commit it).
- API env: `DATABASE_URL`, `DATABASE_SSL=true`, `DATABASE_SSL_REJECT_UNAUTHORIZED=true`, `DATABASE_POOL_MAX` (1–20).
- Run the **read-only** verifier before cutover:

  ```bash
  npm run db:verify-wasmer -w @disbursement/api
  ```

  It checks URL shape, TLS configuration, pool settings, server identity/negotiated TLS, migration state, required tables, privileges and row counts inside a `BEGIN READ ONLY` transaction, redacts credentials, and performs no writes.
- Run the SQL order in section 4, then `database/production-handover/verification.sql`.
- WAL/PITR, backup retention and production cutover remain untested here; only the logical dump/restore drill in `backup-restore.md` was exercised locally. Confirm these with the Wasmer provider before relying on them.

## 7. Vercel requirements

See `docs/VERCEL.md` for the complete source-derived env checklist and validation checklist. In summary:

| Setting | Web | API |
| --- | --- | --- |
| Root Directory | `apps/web` | `apps/api` |
| Framework | Next.js | Other |
| Install Command | `npm ci --prefix ../..` | `npm ci --prefix ../..` |
| Build Command | `npm --prefix ../.. run build:web:vercel` | `npm --prefix ../.. run build:api:vercel` |
| Entry | n/a | `api/[[...path]].ts` |

Key API env: `NODE_ENV`, `DATABASE_URL`, `DATABASE_SSL*`, `DATABASE_POOL_MAX`, `CORS_ORIGIN`, `TRUST_PROXY`, `AUTH_COOKIE_*`, `LOGIN_RATE_LIMIT_*`, plus one-time bootstrap variables. Web env: `NEXT_PUBLIC_API_URL` (public, no secrets).

No Vercel project, env value or deployment was created by this agent. All deployment validation items are BLOCKED until you deploy and record results.

## 8. Windows installer

- Artifact: `apps/desktop/dist-installer/SARF-Setup-x64.exe` (unsigned, x64 NSIS, ~105 MB).
- Rebuild from a clean checkout: `npm run dist:win -w @disbursement/desktop`. The script generates the icon first; `better-sqlite3` is rebuilt for Electron 36.9.5 x64. On this machine node-gyp needed a real Python executable via `npm_config_python`.
- The packaged Electron app is a shell that loads the web UI from `DESKTOP_WEB_URL` (default `http://localhost:3000`); it does not bundle a standalone web server. This is the existing architecture and was not changed.
- Verified: build, silent install/uninstall, native SQLite query under packaged Electron, app launch and local schema creation. **Not verified:** full packaged GUI data flow, upgrade from a real prior release, code signing.

## 9. Security findings and open issues

| Finding | Status |
| --- | --- |
| Passwords bcrypt-hashed; no plaintext in code, SQL, tests, docs or logs | PASS |
| Forced password change, session revocation and password-free audit event | PASS |
| Owner scoping and CSRF protection for cookie-auth mutations | PASS |
| `.env` not committed; `.env.example` contains only placeholders | PASS |
| `.env.example` legacy unused names (`APP_NAME`, `API_BASE_URL`, `NEXT_PUBLIC_APP_ENV`, `SYNC_API_URL`, `SYNC_POLL_INTERVAL_MS`) | Documented in `docs/VERCEL.md`; not part of production env |
| In-memory `express-rate-limit` is per-instance; no shared store for multi-instance serverless | OPEN — needs a shared store before scale |
| `npm audit --omit=dev`: 1 high runtime advisory (`zod`); major upgrades to `zod` 4 / `vitest` 5 / `electron` 45 not applied | OPEN — requires explicit approval; `extract-zip` has no fixed release |
| Installer unsigned | OPEN — no certificate supplied |
| WAL/PITR and production cutover | OPEN — untested |

## 10. Blockers carried into production handover

1. Wasmer endpoint connection/TLS/version/privileges/migration state not verified against the real service.
2. Vercel deployment, env configuration, proxy trust, CORS/cookies, function timeout and cold starts not verified.
3. Real `farouk` bootstrap with a user-supplied temporary password not executed.
4. Full packaged GUI data-integrity sequence and installer upgrade preservation not executed.
5. Code signing and publishing not performed.
6. WAL/PITR and cutover rehearsal not performed.
7. Shared multi-instance rate-limit store unresolved.
8. Dependency major upgrades unapproved.

No blocker is hidden or reclassified as PASS.

## 11. Exact manual steps for the user

1. **Push (you authorize and run):** from `D:\work\sarf`, add the correct remote and push the existing `master` history:

   ```bash
   git remote add origin https://github.com/Escanorh/SARF.git
   git push -u origin master
   ```

   Do **not** run `git init`, `git branch -M main`, or use the `Escanorfh` URL from the pasted setup instructions. If the GitHub default branch must be `main`, rename it deliberately yourself first.
2. **Database:** provision Wasmer PostgreSQL, set API env, run `npm run db:verify-wasmer -w @disbursement/api`, apply migrations in section 4, run `verification.sql`, and seed reference data.
3. **Admin:** set the three bootstrap variables in the API environment, run `npm run db:bootstrap-admin -w @disbursement/api`, then log in and change the temporary password at first login.
4. **Vercel:** create the two projects with the settings in section 7, configure env from `docs/VERCEL.md`, deploy, and execute the validation checklist there. Record results; do not mark BLOCKED items PASS without evidence.
5. **Desktop:** run the full packaged GUI sequence with a live web/API/DB stack; verify upgrade preservation; obtain a certificate and sign before distributing.
6. **Cutover:** rehearse backup/restore and WAL/PITR with the provider, decide on a shared rate-limit store and dependency upgrades, then schedule production cutover.

This agent performed **no** push, deployment, provisioning, signing, publishing, production DB write or destructive operation.
