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
| 01 | `02_EFMS_001_ROUTING.md` | EFMS-001 SPA routing | **FIXED — NOT YET VERIFIED** (v1 promoted still 404; v2 `path:/index.html` in Preview `dpl_2FGAG98NXDw6VGjpFt4qVNJ5G9BQ` @ `ba97a8f`) | `345e004`, `4dbd327`, `ba97a8f` | **2nd owner promotion** |
| 02 | `03_EFMS_004_RELEASE_ALIGNMENT.md` | EFMS-004 release alignment | **PARTIALLY FIXED** (promoted `46392a5`; Sync 500 found+fixed live; SPA pending 2nd promote) | `46392a5` | Owner promotion #2 |
| 03 | `04_EFMS_003_MMS_CONNECTIVITY.md` | EFMS-003 MMS tunnel 530 | NOT STARTED | — | External owner |
| 04 | `05_EFMS_006_007_DAILYLOG_INTEGRITY.md` | EFMS-006 + EFMS-007 (Option A approved) | NOT STARTED | — | Automated + staging tests |
| 05 | `06_EFMS_008_009_AUTHORIZATION.md` | EFMS-008 (Option A) + EFMS-009 (Option A) | NOT STARTED | — | Authorization tests |
| 06 | `07_EFMS_002_DEPENDENCY_REMEDIATION.md` | EFMS-002 waves A–F | NOT STARTED | — | Each wave reviewed independently |
| 07 | `08_EFMS_005_CODE_HYGIENE.md` | EFMS-005 Semgrep hygiene | NOT STARTED | — | Semgrep/build verification |
| 08 | `09_FINAL_REGRESSION_AND_REAUDIT.md` | Final re-audit | NOT STARTED | — | Final report |

Status values: NOT STARTED · IN PROGRESS · BLOCKED (reason) · FIXED — VERIFIED (only with executed evidence) · FIXED — NOT YET VERIFIED · PARTIALLY FIXED · OPEN.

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
