# 03 — EFMS-004: Release Alignment (Task 02)

| Field | Value |
|---|---|
| **Severity** | MEDIUM |
| **Status** | **PARTIALLY COMPLETED** — Git state established; Vercel deployment metadata UNKNOWN (no CLI/token access) |
| **Task** | 02 — EFMS-004 Release Alignment & Deployment Readiness |
| **Branch** | `fix/efms-controlled-remediation` |
| **Remote** | `https://github.com/Escanorfh/KK.git` (`origin`) |
| **Production URL** | `https://efms-kk.vercel.app` (read-only probes only) |
| **Production promoted by this task?** | **No** |

## 1. Executive summary

This task investigated whether the GitHub repository, Vercel Preview and Vercel Production
represent the same code revision, and whether the release pipeline is ready for a controlled
release.

What could be established:

- The Git side is fully known: branch `fix/efms-controlled-remediation` was at
  `40013ed2dec5206ed77079bcb21582acc27e0f47`, synchronized with its remote, while
  `origin/main` is at `6b85d696fda0dd1224e2055e2edc385985a806f4`. The two lines have diverged:
  **117 commits only on main and 30 commits only on the remediation branch**.
- Live Production (read-only GET probes, 2026-12-17): `/api/health` → 200,
  `/api/health/db` → 200, `/api/sync/status` → 401 (route exists, authentication required).
- The repository configuration shows the Vercel build is driven by `vercel.json`
  (frontend build, `frontend/dist`, `api/index.ts` serverless function, rewrites, crons).

What could not be established:

- No Vercel CLI and no `VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` are available in
  this environment, and no authorized Vercel dashboard session is available to the agent.
  Therefore the latest Preview and Production deployment IDs, their Git commit SHAs, their
  branches, their status and the Production alias assignment are **UNKNOWN**. They were not
  guessed.

Consequence: the release mismatch (repository newer than Production) is **suspected and
evidence-supported, but not proven**. No Production change of any kind was made.

## 2. Current Git state

All values come from `git` commands executed in `F:\KK-publish` (the Git working copy on this
machine; `F:\KK-main` is a non-Git documentation copy and was not used for Git evidence).

| Item | Value |
|---|---|
| Current branch | `fix/efms-controlled-remediation` |
| HEAD at investigation start | `40013ed2dec5206ed77079bcb21582acc27e0f47` |
| Remote branch before this task | `origin/fix/efms-controlled-remediation` = `40013ed…` (no ahead/behind) |
| HEAD after this task's push | `12c32d8` (see §2.2) |
| `origin/main` | `6b85d696fda0dd1224e2055e2edc385985a806f4` |
| Divergence `origin/main...HEAD` | **117** commits only on main · **30** commits only on the remediation branch |
| Local `main` ref | `40013ed…` — same commit as the remediation HEAD, **not** `origin/main` |

Task 01 commits are present in the history and on the remote branch: `345e004`
(SPA deep-link routing), `4dbd327` (`/api-docs` ordering), `4d61038` (documentation).

### 2.1 Working tree

At investigation start the working tree was **not clean**: 19 modified tracked files and 5
untracked paths. During this task, and following an explicit user instruction to push them, the
19 modified files plus `backend/src/modules/dailylogs/dailylog.grid.test.ts` were committed and
pushed as `12c32d8`. The remaining untracked paths are generated artifacts and were deliberately
**not** committed or deleted: `EFMS-dayPage-EXCEL-GRID-REPORT.md`, `EFMS-report.html`,
`EFMS-report.pdf`, `docs/catalog/`.

### 2.2 Push performed during this task

`git push origin fix/efms-controlled-remediation` → `40013ed..12c32d8` (fast-forward, no force).
This updates the GitHub branch only. It does **not** promote anything to Vercel Production unless
that branch is mapped to Production, which is UNKNOWN (see §5 and §7).

### 2.3 Branch anomaly

The local `main` ref points at the remediation HEAD (`40013ed…`), not at `origin/main`
(`6b85d69…`). This is a local-only anomaly: it means a careless `git push origin main` from this
copy would push a completely different history. No operation on `main` was performed.

## 3. Current Preview deployment state

| Field | Value |
|---|---|
| Latest Preview deployment | UNKNOWN |
| Deployment ID | UNKNOWN |
| Git commit SHA | UNKNOWN |
| Branch | UNKNOWN (expected remediation branch, not verified) |
| Deployment status | UNKNOWN |
| Creation time | UNKNOWN |
| Superseded by newer deployment? | UNKNOWN |
| SSO protection | UNKNOWN now; earlier Task 01 documentation records a Vercel SSO login redirect on Preview URLs |

Reason for UNKNOWN: no Vercel credentials/CLI in this environment (see §9, blocker B-1).
No secret or environment-variable values were printed.

## 4. Current Production deployment state

| Field | Value |
|---|---|
| Latest Production deployment | UNKNOWN |
| Deployment ID | UNKNOWN |
| Git commit SHA | UNKNOWN |
| Branch | UNKNOWN |
| Production alias | `https://efms-kk.vercel.app` serves traffic; alias assignment metadata not inspectable |
| Deployment status | UNKNOWN |

Production is reachable (see §6), but its deployment identity cannot be read without Vercel
access. Previous documents in this folder recorded a "v5" Production deployment and a post-promotion
23/23 SPA verification dated 2026-12-15. Those are **historical claims from an earlier session**;
they were not re-verified in this task and must not be treated as current deployment metadata.

## 5. Commit SHA comparison

| Item | Branch | Commit SHA | Deployment | Status |
|---|---|---|---|---|
| Repository remediation branch | `fix/efms-controlled-remediation` | `12c32d8` (was `40013ed` at investigation start) | N/A | Synchronized with `origin` after push |
| Latest Preview | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Latest Production | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |

Required determinations:

1. **Which commit is running in Production?** UNKNOWN. Cannot be attributed without deployment metadata.
2. **Which commit is deployed to Preview?** UNKNOWN.
3. **Is Preview using the latest remediation commit?** UNKNOWN.
4. **What commits are missing from Production?** UNKNOWN exactly. If Production is built from
   `origin/main`, then all 30 remediation-only commits are missing, including `345e004`,
   `4dbd327`, `4d61038` (Task 01), `9a520e8`, `3a20256` and `12c32d8`.
5. **Are there unvalidated changes on the remediation branch?** At investigation start, yes: the
   working-tree changes were uncommitted. After this task, `12c32d8` passed backend 305/305 tests,
   backend `tsc` and the frontend build locally (§10, Gate B). Deployment-side validation (Preview
   matrix) is still pending.
6. **Is there an unexpected deployment or branch mismatch?** Yes on the Git side: the local `main`
   ref is not `origin/main` (§2.3). A Production-versus-repository mismatch is suspected but
   unproven (§7).

## 6. API endpoint verification results

Read-only GET probes against `https://efms-kk.vercel.app`, executed 2026-12-17. No POST, PUT,
PATCH or DELETE requests were sent; no data was created, modified or deleted.

| Endpoint | Method | HTTP | Content type | Response body | Interpretation |
|---|---|---|---|---|---|
| `/api/health` | GET | 200 | `application/json` | `{"status":"ok"}` | API process is up |
| `/api/health/db` | GET | 200 | `application/json` | `{"db":"ok","schema":{"ok":true}}` | Database reachable; deployed schema check reports ok |
| `/api/sync/status` | GET | 401 | `application/json` | `{"message":"Unauthorized"}` | Route exists and enforces authentication |

`/api/sync/status` returning 401 rather than 404 shows the route exists in the deployed
revision. It does not identify the deployed commit, because many revisions contain the route.
The audit's original 404 symptom is therefore not reproducible anonymously today, but the
deployed revision remains UNKNOWN (§5).

## 7. Identified release mismatch

| ID | Severity | Finding |
|---|---|---|
| R-1 | HIGH | **Production revision is unattributable.** No deployment ID or commit SHA can be read without Vercel access, so it is impossible to say which code is live. |
| R-2 | MEDIUM | **Remediation branch is not merged into `main`.** 30 commits (Task 01 routing, EFMS-004 sync fix lineage, EFMS-006/007/008/009 fixes, day-grid work) exist only on the remediation line. If Production tracks `main`, none of them is live. Branch mapping is UNKNOWN. |
| R-3 | MEDIUM | **Local `main` ref anomaly** (§2.3) — risk of pushing or merging the wrong history from this working copy. |
| R-4 | HIGH | **Database compatibility risk at HEAD.** `12c32d8` adds the Prisma model `UserSector` (used by `scopeSectorIds` inside `requireAuth`), and the repository has no migration files (schema is applied with `prisma db push`). Deploying to an environment whose database lacks `core.UserSector` would fail authenticated requests for non-ROOT/ADMIN users at runtime. DB compatibility must be confirmed before any Production promotion. |

## 8. Root cause, if proven

**Not proven.** The evidence-supported hypothesis is:

- Production deployments have historically been produced by manual owner promotion of Preview
  deployments (recorded in earlier task documents), not by automatic deployment of the
  remediation branch.
- The remediation branch has diverged from `origin/main` (30 versus 117 commits), so
  "the repository contains changes not available in Production" is expected while the branch is
  unmerged and unpromoted.

Missing proof: Vercel deployment metadata (IDs, commit SHAs, branch mapping). Until that is
available the mismatch stays a hypothesis, not a root cause.

## 9. Unverified assumptions and blockers

**Assumptions (unverified):**

- Production is built from `origin/main` or another long-lived production branch.
- A push to a branch creates a Preview deployment (Vercel Git integration active).
- Preview deployments are SSO-protected.

**Blockers:**

| ID | Blocker | Needs |
|---|---|---|
| B-1 | No Vercel CLI and no `VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID`; no dashboard session | User authentication / Vercel access |
| B-2 | Production branch mapping unknown | Vercel project settings (read-only) |
| B-3 | Deployment protection prevents anonymous Preview probing | Authorized authenticated session |
| B-4 | Database compatibility of the `UserSector` schema change unverified; Production DB state unknown | DB owner decision + approved migration process |
| B-5 | Local `main` ref anomaly | Local Git housekeeping |

## 10. Recommended release procedure

Future release process. **No step below is authorized for Production by this document.**

### Gate A — Source readiness

- [ ] Correct branch selected: `fix/efms-controlled-remediation` (or a reviewed release branch).
- [ ] Working tree reviewed; only intended changes committed.
- [ ] No unintended changes (generated artifacts excluded or intentionally included).
- [ ] Required commits present (`git log` compared with the intended release commit).
- [ ] No unresolved merge conflicts.
- [ ] Release commit identified by full SHA (never inferred from a deployment URL).

### Gate B — Automated verification

- [x] Backend tests pass: `npm --prefix backend test` → **305/305** (executed 2026-12-17 on the changes that became `12c32d8`; re-run on the final release commit).
- [x] Frontend build passes: `npm --prefix frontend run build` (`tsc -b && vite build`) → success.
- [x] TypeScript checks pass: backend `npm run build` (`tsc`) → clean.
- [ ] Relevant API tests pass on the release commit.
- [ ] Routing tests pass on the release commit.
- [ ] No critical regression discovered.

### Gate C — Preview verification

- [ ] Preview deployment reaches READY.
- [ ] Preview commit SHA matches the intended release commit.
- [ ] Authentication works.
- [ ] Direct frontend routes work.
- [ ] Refresh on nested routes works.
- [ ] API endpoints return expected responses.
- [ ] Static assets load correctly.
- [ ] No critical browser console errors.

If Preview is protected by SSO, use only an authorized authenticated session. Do not bypass
the protection.

### Gate D — Production approval (MUST REMAIN UNCHECKED during Task 02)

- [ ] Release commit reviewed.
- [ ] Release notes prepared.
- [ ] Database compatibility checked (see R-4: `UserSector` / `prisma db push`).
- [ ] Rollback procedure documented (previous Production deployment ID recorded).
- [ ] Production impact assessed.
- [ ] Explicit user approval obtained.

### Gate E — Production release (outside Task 02 scope)

Not performed and not authorized. When it happens, it must end with a mandatory post-promotion
smoke test and a recorded deployment ID.

## 11. Production safety checklist

- [ ] Production deployment identified and recorded (ID + commit SHA).
- [ ] Release commit reviewed by the owner.
- [ ] Database compatibility confirmed; any migration separately approved.
- [ ] Rollback deployment recorded as a rollback candidate.
- [ ] Release notes and impact assessment prepared.
- [ ] Explicit written approval obtained before promotion.
- [ ] Post-promotion smoke executed and recorded.

All items are unchecked. This task performed no Production operation: no promotion, no
deployment, no environment/secret change, no migration, no data change.

## 12. Explicit approval requirements

- Any Production promotion, deployment, environment-variable change, secret change, database
  migration or Vercel setting change requires a **separate, explicit approval from the user**.
- A passing test suite, a READY Preview deployment, this document, or silence does **not**
  constitute approval.
- Vercel access itself requires the user's authorization; the agent cannot authenticate.

## 13. Final task status

**Task 02: PARTIALLY COMPLETED.**

- Delivered: Git state evidence, repository/Vercel configuration inspection, read-only API
  verification, mismatch analysis, release procedure (Gates A–E), Production safety checklist,
  approval requirements, and this document plus the Task 02 row in the master plan.
- Blocked: Vercel Preview/Production deployment metadata (B-1 to B-3). All such fields are marked
  UNKNOWN rather than guessed.
- No Production promotion, deployment, environment change, migration or data modification
  occurred.
