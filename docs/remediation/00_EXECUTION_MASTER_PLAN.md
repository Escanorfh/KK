# 00 — Execution Master Plan (EFMS-EXEC-001)

| Field | Value |
|---|---|
| **Program** | Controlled remediation, testing & release (EFMS-EXEC-001) |
| **Repository** | `https://github.com/Escanorfh/KK.git` |
| **Remediation branch** | `fix/efms-controlled-remediation` (created from `feat/immediate-transfers` @ `25c81c8e6c8970d913c99e2e729cdd160f6d0e56`) |
| **Production** | `https://efms-kk.vercel.app` (read-only during this program; **no promotion without owner approval**) |
| **Mode** | One task at a time; tests before/after each fix; stop at every gate (Master Plan §16) |

## Task register (single source of truth)

| Order | Task doc | Finding(s) | Status | Commit(s) | Gate |
|---|---|---|---|---|---|
| 00 | `01_BASELINE_AND_SAFETY.md` | Baseline & safety | **FIXED — VERIFIED** (baseline evidence) | `b511bac` | Baseline clean & understood |
| 01 | `02_EFMS_001_ROUTING.md` | EFMS-001 SPA routing | **FIXED — VERIFIED (production 23/23)** | `345e004`…`1c5b8a7` (failed), `4675202`, `7bcf1b4` | Closed |
| 02 | `03_EFMS_004_RELEASE_ALIGNMENT.md` | EFMS-004 release alignment | **PARTIALLY COMPLETED** (release procedure documented; Vercel deployment metadata UNKNOWN) | `40013ed`…`12c32d8` | Vercel access required |
| 03 | `04_EFMS_003_MMS_CONNECTIVITY.md` | EFMS-003 MMS tunnel 530 | **BLOCKED — EXTERNAL INFRASTRUCTURE** (EFMS side verified correct; handoff written) | — | MMS infra owner |
| 04 | `05_EFMS_006_007_DAILYLOG_INTEGRITY.md` | EFMS-006 + EFMS-007 (Option A approved) | **FIXED — NOT YET VERIFIED** (289/289 unit+source-guard; DB staging matrix pending) | `9a520e8` | Staging DB + owner promotion |
| 05 | `06_EFMS_008_009_AUTHORIZATION.md` | EFMS-008 (Option A) + EFMS-009 (Option A) | **FIXED — NOT YET VERIFIED** (298/298 unit+guards; live two-user matrix pending staging) | `3a20256` | Staging accounts + owner promotion |
| 06 | `07_EFMS_002_DEPENDENCY_REMEDIATION.md` | EFMS-002 waves A–F | NOT STARTED | — | Each wave reviewed independently |
| 07 | `08_EFMS_005_CODE_HYGIENE.md` | EFMS-005 Semgrep hygiene | NOT STARTED | — | Semgrep/build verification |
| 08 | `09_FINAL_REGRESSION_AND_REAUDIT.md` | Final re-audit | NOT STARTED | — | Final report |

Status values: NOT STARTED · IN PROGRESS · BLOCKED (reason) · FIXED — VERIFIED (only with executed evidence) · FIXED — NOT YET VERIFIED · PARTIALLY FIXED · OPEN.

**Evidence notes**
- Task 01 §10: v5 Preview `dpl_3i7Me6FBEfzLQcqZ4gKHmS1PUqm8` — SPA routes 23/23 200 html; `/api/health` 200 json; `/api/nonexistent-xyz` 404 json; JS asset 200. Share-link session, read-only GETs. Authed Preview login 500 `DATABASE_URL مفقود` = expected (envs production-only). **Production promotion of v5 still required.**
- Task 02 §2–§9: Git side established in `F:\KK-publish` (branch `fix/efms-controlled-remediation` @ `12c32d8`, in sync with origin; `origin/main` = `6b85d69`; 117 behind / 30 ahead). Vercel Preview/Production deployment IDs and commit SHAs **UNKNOWN** — no CLI/token access in this environment; Production revision cannot be attributed. Read-only probes 2026-12-17: `/api/health` 200, `/api/health/db` 200, `/api/sync/status` 401 (route exists, auth required). DB compatibility of `UserSector` (`12c32d8`) must be confirmed before any promotion. No production change made.

## Approved business decisions (Master Execution Plan §13 — do not re-ask)
- **EFMS-007 Option A:** refresh daily-log snapshot from the *effective* assignment on the log date. No historical backfill.
- **EFMS-009 Option A:** original requester OR ROOT/ADMIN may cancel a PENDING transfer.
- **EFMS-008 Option A:** shared sectors stay visible via ProjectSector; equipment counts scoped to the requester's projects; ROOT/ADMIN global behaviour preserved.

## Still open (must not be silently resolved)
Null-project equipment visibility · Project POST/PUT authorization · GPS permission surface · `xlsx` replacement choice · any newly discovered policy.

## Hard prohibitions (whole program)
No production DB writes · no production migrations · no production env/DNS/branch-setting changes · no production promotion without approval · no destructive/active scans on production · no unrelated workflow changes · no force-push · no merge to production branch by the agent.

## Reading order completed for this program
Phase 1 (`00`–`14` + EFMS-001…005), Phase 2 (`15`–`20` + EFMS-006…009), `EFMS_REMEDIATION_MASTER_PLAN.md` — located in the audit toolkit workspace, cross-checked against current source (see `01_BASELINE_AND_SAFETY.md`).
