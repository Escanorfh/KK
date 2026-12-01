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

### Stage 2 — Database handover (`database/production-handover/`) — target: PASS locally / PARTIAL for Wasmer
- Generate all SQL from the actual migrations; never hand-write business logic.
- Deliver `README.md`, `001_initial_schema.sql` (clearly marked as consolidated fresh-install reference), copies of migrations 001–005 (plus any additive Phase 7 migration), `bootstrap_reference_data.sql`, `verification.sql`, and backup/restore procedure.
- Acceptance: SQL checked against local PostgreSQL 18; fresh-install script + incremental path both produce the same required objects; verification.sql returns zero failures on a seeded isolated database; no secrets or destructive statements.

### Stage 3 — Secure FAROUK administrator bootstrap — PARTIAL locally verified / production BLOCKED
- Additive migration `006_password_change_required.sql` adds `users.password_change_required` (default false), so existing accounts are unaffected.
- Bootstrap remains env-driven and idempotent; supplied password is hashed with the existing bcrypt implementation, never logged or stored in plaintext.
- Bootstrap-created accounts are flagged for password change at first login; existing accounts are never silently reset.
- Add smallest safe first-login password-change flow (API + middleware + minimal web UI) with a new-password policy and audit event.
- Acceptance: automated tests cover creation, repeat bootstrap (no duplicate/no reset), login flag, change-password success, weak/mismatched password rejection, and continued access for unflagged users.

### Stage 4 — Vercel readiness — target: PARTIAL (deployment itself BLOCKED)
- Confirm API serverless root `apps/api` and handler export; document web/API roots and build commands.
- Produce exhaustive env-var checklist derived from source only, with purpose/required/format/location; no invented variables, no values.
- Produce deployment validation checklist (health, login, CSRF, CORS, cookies, DB pooling, cold starts, request limits, multi-user isolation).
- Acceptance: reproducible local build of both apps; every documented variable traced to a source use; no push or deploy performed.

### Stage 5 — Desktop packaging — target: PARTIAL (full E2E BLOCKED without server)
- Replace provisional identity with SARF app name/id/metadata/icon; output `SARF-Setup-x64.exe`.
- Rebuild `better-sqlite3` for the exact Electron ABI (not just Node), and verify inside the packaged app.
- Verify userData database location, upgrade/reinstall preservation, logout data retention and outbox durability.
- Acceptance: installer builds; silent install/uninstall succeeds; packaged app launches; packaged native module passes a real SQLite query; documented test report with explicit PASS/PARTIAL/BLOCKED classification.

### Stage 6 — Integration validation — target: PARTIAL (external environments BLOCKED)
- Run all locally executable API/desktop tests, including new password-change and bootstrap tests.
- Provide scenario matrix covering auth, permits, DB attribution/transactions, offline/outbox, multi-user/device isolation, Excel and reports; mark each item honestly.
- Acceptance: no FAIL in locally executable tests; external scenarios marked BLOCKED, not PASS.

### Stage 7 — Final handover — target: PARTIAL
- Final report with implemented items, files, commits, tests, installer status, SQL order, env requirements, bootstrap instructions, security findings, blockers and exact manual steps for the user.

---

## 3. Non-negotiable operating rules for this phase

- No push, no `git init`, no branch rename, no remote addition, no Vercel deployment, no Wasmer provisioning, no signing/publishing.
- No destructive database operations, no production data, no direct production DB writes outside the migration runner/bootstrap.
- No secrets in files, logs, tests, docs or agent output.
- Every external claim is classified PASS/PARTIAL/BLOCKED/FAIL with evidence; unverified items are never marked PASS.
