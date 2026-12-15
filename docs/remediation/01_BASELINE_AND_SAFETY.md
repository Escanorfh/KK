# 01 — Baseline and Safety (Task 00)

**Status:** IN PROGRESS — baseline established; awaiting Task 01 gate (Preview verification plan) before any source change.
**Executed:** 2026-12-15 (this session). **Safety rule honoured:** no existing work discarded; the single dirty file was identified and left untouched.

## 1. Repository state (verified)

| Item | Value |
|---|---|
| Remote | `origin https://github.com/Escanorfh/KK.git` (fetch/push) |
| Working branch at start | `feat/immediate-transfers` |
| HEAD | `25c81c8e6c8970d913c99e2e729cdd160f6d0e56` — `fix(desktop): stop silent same-day overwrite of daily logs + route Electron API via Main Process https` |
| Remote HEAD | identical (`25c81c8… refs/heads/feat/immediate-transfers`) — local == remote, nothing unpushed |
| Remediation branch | **`fix/efms-controlled-remediation`** created from HEAD (no force, no overwrite) |
| Node / npm | v22.23.2 / 10.9.8 |
| Lockfiles | `frontend/package-lock.json`, `backend/package-lock.json` present |
| Prisma | `backend/prisma/schema.prisma` + `desktop.prisma`; manual migrations in `prisma/migrations-manual/` (2026-11-05 … 2026-11-17) + `manual-ops/` — **none will be run against production in this program** |
| Electron | `frontend/electron/{main.cjs,preload.cjs}` + `frontend/electron-builder.yml` (NSIS x64, unsigned) |
| Vercel config | root `vercel.json` (services mode: backend+frontend, rewrites, cron) + `frontend/vercel.json` (vite SPA rule) — see EFMS-001 |

## 2. Working-tree safety

| Finding | Detail | Handling |
|---|---|---|
| Dirty file (only one) | `M frontend/build/icon.png` — binary 7650 → 3213 bytes, sha256 differs from HEAD (`5ef85148…` vs `4dde39f4…`) | Generated-artifact churn from the previous `app:installer` icon step (`scripts/gen-icons.mjs` writes `public/` + `build/`). **Not user source work. Left unstaged and untouched** — it is excluded from every remediation commit unless a task explicitly regenerates icons. Branch creation does not affect it. |
| Untracked files | none at baseline (`git status --short` shows only the icon modification above) | — |
| Destructive ops | none performed (no reset/checkout/stash/force) | — |

## 3. Baseline test results (actually executed, this session)

| Command | Result |
|---|---|
| `backend: npm test` (`tsx --test …281 tests`) | **281 pass / 0 fail / 0 skipped** (exit 0) — matches historical audit baseline; no pre-existing failures |
| `frontend: npm run build` (`tsc -b && vite build`) | **succeeded** (exit 0; PWA precache generated) |
| `backend: npx tsc -p tsconfig.json --noEmit` | **clean** (no errors) |
| `frontend: npx tsc -b` | **clean** (no errors) |
| ESLint | **not configured** (no eslint config/binary in either package) — recorded as absent, not invented |
| Semgrep (prior audit) | 1.189.0 available in toolkit; 3 LOW findings (EFMS-005) — re-run belongs to Task 07 |

Frontend has **no test script** (no vitest/jest) — frontend verification is build + browser/route smoke (Tasks 01/08).

## 4. Production baseline probes (read-only, this session)

| Probe | Result | Meaning |
|---|---|---|
| `GET /api/health` | 200 `{status:ok}` | Backend function alive |
| `GET /api/health/db` | 200 `{db:ok, schema:{ok:true}}` | DB reachable, required columns present |
| `GET /api/sync/status` | 404 json | Sync API (HEAD `e3e6785`) **not in production** — confirms EFMS-004 lag |
| `GET /` | 200 html | App shell serves at root |
| `GET /login`, `/select`, `/dashboard` | **404 text/plain** | EFMS-001 still reproduces exactly as audited |

## 5. Safety checklist for subsequent tasks

- [x] Baseline commit pinned (`25c81c8…`) and recorded here + in `00_EXECUTION_MASTER_PLAN.md`
- [x] Dedicated branch created; production branch untouched
- [x] Dirty generated icon excluded from commits (verify with `git status` before every commit)
- [x] No production writes/migrations/promotions performed or planned without gates
- [ ] Task 01 entry gate: confirm finding still reproduces (done above for prod; Preview/local re-test inside Task 01)

## 6. Remaining risks / notes

- Production ≠ HEAD (EFMS-004): any "fixed at HEAD" claim must distinguish Preview-verified vs Production-verified.
- MMS tunnel still down (EFMS-003, external) — Task 03 expected `BLOCKED — EXTERNAL INFRASTRUCTURE` unless recovered meanwhile.
- OSV-Scanner Go binary download was in-flight in the toolkit background process at last check; dependency wave (Task 06) must re-run `npm audit` fresh regardless.
