# Phase 7 — Production Delivery, Deployment & Desktop Release

## 1. Scope, baseline and audit

### Verified repository state (before changes)

| Item | Observed value |
| --- | --- |
| Branch | `master` |
| HEAD | `1df229b96f2679b3a858016e437e7e075c74c162` |
| Working tree | clean (`git status --porcelain=v1` empty) |
| Remotes | none |
| Accepted Phase 6 baseline | `f678b32d08efcd320f3213dfaeb6deaa3a281616` |
| Baseline relationship | confirmed ancestor (4 commits behind HEAD) |
| Commits since baseline | `a65a490` (safe dependency overrides), `416ae45` (Windows NSIS packaging), `fab57e3` (backup/restore drill), `1df229b` (read-only Wasmer verifier) |

The baseline commit named in the Phase 7 request is an ancestor, not HEAD. The four later commits are authorized work already completed and verified in the previous stage. Nothing was reset or rewritten; all Phase 1–6 history is preserved.

### Rejected instruction

The request included copy-pasted commands `git init`, `git branch -M main`, `git remote add origin https://github.com/Escanorfh/SARF.git` and `git push -u origin main`. These are **not executed**: they contradict the explicit requirements to preserve existing history, to let the user authorize and perform the push, and they reference a different repository owner (`Escanorfh` vs `Escanorh`). No remote is added and nothing is pushed by this agent.

### Architecture and business-rule constraints (unchanged)

- PostgreSQL remains the central source of truth; SQLite remains desktop-only offline persistence.
- Electron web/API serverless entry point stays `apps/api/api/index.ts` → `src/app.ts`.
- Migrations 001–005 are immutable. Only additive migrations are introduced.
- Excel template v1, duplicate paper permit numbers, import/overwrite semantics, audit history, soft delete, optimistic concurrency and per-operation idempotency are unchanged.
- No new RBAC roles are invented; owner scoping and explicit conflict preservation remain in force.
- No `.env` file, plaintext password, connection string, token or secret is committed or printed.

### Carried-over Phase 6 blockers

1. Wasmer connection/TLS/version/migration diagnostics not run against the real endpoint (verifier exists, only locally dry-run).
2. Vercel project settings, function timeout, proxy trust, CORS/cookies and cold starts not verified in a real deployment.
3. Full packaged-GUI data-integrity sequence, installer upgrade preservation, approved app identity/icon and signing not verified.
4. WAL/PITR and production cutover not tested; only a logical dump/restore drill passed.
5. Shared rate-limit store for multi-instance serverless throttling unresolved.
6. Dependency advisories requiring unapproved major upgrades (`zod` 4, `vitest` 5, `electron` 45); `extract-zip` has no fixed release.

---

## 2. Execution stages and acceptance criteria

Status values: **PASS** (verified with evidence), **PARTIAL** (implemented but externally unverifiable here), **BLOCKED** (requires user action/external access), **FAIL** (test failed).

### Stage 1 — Repository and environment audit — PASS
- [x] Git branch/HEAD/status/remotes verified.
- [x] Baseline ancestry confirmed; no history rewrite.
- [x] Architecture, Phase 6 documentation and blockers read.
- [x] No `.env` files; `.gitignore` covers `.env`, build output and installer output.
- [x] Secret scan of tracked files found no committed credentials.
- [x] This plan written and committed before implementation.

### Stage 2 — Database handover (`database/production-handover/`) — PASS locally / PARTIAL for Wasmer
- [x] SQL generated from actual migrations 001–005; no business logic hand-written.
- [x] `README.md`, consolidated `001_initial_schema.sql`, per-migration copies, `ensure_migration_tracking.sql`, `record_migrations.sql`, `bootstrap_reference_data.sql`, `verification.sql` and backup/restore procedure delivered.
- [x] Fresh-install and raw-SQL incremental paths verified on isolated PostgreSQL 18 databases; both report PASS for all 13 checks (14 tables, 17 indexes, 28 FKs, 6 recorded migrations, no orphans, no destructive statements). Temporary databases dropped after validation.
- [ ] Real Wasmer endpoint connection/TLS/version/migration verification — BLOCKED (no credentials or endpoint configuration supplied).

### Stage 3 — Secure FAROUK administrator bootstrap — PARTIAL locally verified / production BLOCKED
- Additive migration `006_password_change_required.sql` adds `users.password_change_required` (default false), so existing accounts are unaffected.
- Bootstrap remains env-driven and idempotent; supplied password is hashed with the existing bcrypt implementation, never logged or stored in plaintext.
- Bootstrap-created accounts are flagged for password change at first login; existing accounts are never silently reset.
- Add smallest safe first-login password-change flow (API + middleware + minimal web UI) with a new-password policy and audit event.
- Acceptance: automated tests cover creation, repeat bootstrap (no duplicate/no reset), login flag, change-password success, weak/mismatched password rejection, and continued access for unflagged users.

### Stage 4 — Vercel readiness — PARTIAL (deployment itself BLOCKED)
- Confirm API serverless root `apps/api` and handler export; document web/API roots and build commands.
- Produce exhaustive env-var checklist derived from source only, with purpose/required/format/location; no invented variables, no values.
- Produce deployment validation checklist (health, login, CSRF, CORS, cookies, DB pooling, cold starts, request limits, multi-user isolation).
- Acceptance: reproducible local build of both apps; every documented variable traced to a source use; no push or deploy performed.

### Stage 5 — Desktop packaging — PARTIAL (full GUI data-integrity E2E BLOCKED without live web/API/DB)
- [x] SARF identity applied: `appId: com.sarf.desktop`, `productName: SARF`, `SARF-Setup-x64.exe`, 256×256 generated icon, x64 NSIS shortcuts/uninstall metadata.
- [x] `better-sqlite3` rebuilt for Electron 36.9.5 x64 ABI 135; packaged native module executed a real SQLite query under `ELECTRON_RUN_AS_NODE=1` (SQLite 3.54.1).
- [x] Silent install (`/S /D=…`, exit 0) and silent uninstall (`/S`, exit 0) verified in an isolated directory.
- [x] Packaged app launched with an isolated user-data-dir, stayed alive, and created all 14 local SQLite tables with migration `001_init_offline` applied.
- [x] Desktop typecheck PASS and 30/30 desktop tests PASS.
- [x] Defensive one-time legacy-profile DB/session copy added; packaged app retains the package-name-derived userData path, so this is normally a no-op. Migration from a real previous release not verified — BLOCKED without a prior production build.
- [ ] Full first-launch/login/create/restart/persistence/offline create/reconnect/sync/restart data-integrity sequence — BLOCKED (requires a running web server at `DESKTOP_WEB_URL`, API and database, plus interactive GUI).
- [ ] Code signing — BLOCKED (no certificate provided); installer is unsigned.

### Stage 6 — Integration validation — PARTIAL (external environments BLOCKED)
- [x] Full local suite: typecheck PASS; API 69/69 PASS; desktop 30/30 PASS; no FAIL.
- [x] Scenario matrix covering auth, forced password change, permits, DB attribution/transactions, sync/idempotency, multi-user/device isolation, CSRF, Excel, reports, offline/outbox, performance and packaging in [PHASE7-INTEGRATION.md](PHASE7-INTEGRATION.md).
- [x] Every external scenario classified BLOCKED or PARTIAL with evidence; none falsely marked PASS.

### Stage 7 — Final handover — PARTIAL
- Final report with implemented items, files, commits, tests, installer status, SQL order, env requirements, bootstrap instructions, security findings, blockers and exact manual steps for the user: [PHASE7-HANDOVER.md](PHASE7-HANDOVER.md).

---

## 3. Non-negotiable operating rules for this phase

- No push, no `git init`, no branch rename, no remote addition, no Vercel deployment, no Wasmer provisioning, no signing/publishing.
- No destructive database operations, no production data, no direct production DB writes outside the migration runner/bootstrap.
- No secrets in files, logs, tests, docs or agent output.
- Every external claim is classified PASS/PARTIAL/BLOCKED/FAIL with evidence; unverified items are never marked PASS.

## 4. Final deliverables

- [Integration validation matrix](PHASE7-INTEGRATION.md) — scenario-by-scenario statuses and evidence.
- [Final production handover](PHASE7-HANDOVER.md) — files, commits, tests, SQL order, bootstrap, env requirements, blockers and exact manual steps.
- [Vercel readiness](VERCEL.md) — project roots, builds, env checklist and deployment validation checklist.
