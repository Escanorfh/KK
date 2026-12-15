# 03 — EFMS-004: Release Alignment (Task 02)

| Field | Value |
|---|---|
| **Severity** | MEDIUM |
| **Status** | **FIXED — VERIFIED** (production aligned to v5; SPA 23/23 + authed API smoke green) |
| **Production deployment** | v5 @ `7bcf1b4` lineage (owner-promoted; previous rollback candidate `dpl_E12jEizTUPbwTRv7RxgNpWUxhZ73` @ `1c5b8a7`) |
| **Previous production** | `dpl_6uLVKWCyjqDzodn4NKhSzkrRhHpa` @ `8519376` lineage |

## 1. What the owner did
"تم عمل ال Promote to Production" (this turn). Verified by live probes + deployment list:
- `target=production` deployment is now `46392a5` — includes the Sync API and the EFMS-001 config attempt.
- `/api/sync/status` was **404** before → now responds (see §3).
- HEAD of branch continues: `ba97a8f` (SPA path fix, Preview READY `dpl_2FGAG98NXDw6VGjpFt4qVNJ5G9BQ`).

## 2. Post-promotion smoke (actual results)
| Check | Result |
|---|---|
| `/` | 200 html ✅ |
| `/login` `/select` `/dashboard` (+19 more SPA routes) | **404 text/plain** ❌ — EFMS-001 fix incomplete in this deployment |
| `/api/health`, `/api/health/db` | 200 ✅ |
| `/api/projects/options` (authed) | 200 ✅ |
| `/api/sync/status` (authed) | **500 initially** → **200 after fix** (§3) ✅ |
| `/api/inventory?projectId=8` (authed) | 502 `MMS_UNAVAILABLE` (HTTP 530 tunnel) — EFMS-003, expected/external |

## 3. New defect found & fixed during this task
Promoting HEAD exposed a latent crash: `sync.service.ts` applied the generic `{projectId:{in:scope}}` filter to `OilConsumption`, which has **no `projectId` column** in the Prisma schema →
`PrismaClientValidationError: Unknown argument 'projectId'` (500 on `/api/sync/status`).
Fix (`46392a5`): per-entity scoping — `OilConsumption` scoped via `equipment.projectId`; all other entities unchanged. Regression test added; backend 281/281 (282 after new test), `tsc` clean. Production now returns `200 {serverTime, latestUpdatedAt, mode:"web"}`.
Note: this was a defect the original tests could not catch (no DB in unit tests) — recorded as a test-gap lesson for Task 08.

## 4. EFMS-001 second iteration (why production still 404s)
Deployment `46392a5`'s explicit rules routed e.g. `/login` → `{service:"frontend"}` **without a `path`**, so inside the frontend service (Vite static output) the platform looks for a file literally named `login` → miss → platform 404. Root `/` works because the service root resolves `index.html`.
Fix (`ba97a8f`, Preview READY): each explicit SPA rule now targets `{service:"frontend", path:"/index.html"}` (Vercel-documented destination `path` selection). The `/(.*)` catch-all keeps no `path` so static assets (`/assets/*`, `/manifest.webmanifest`, icons…) still resolve normally. `/api/*` and `/api-docs` ordering unchanged (api-docs stays a frontend SPA route before the API rule).
**Needs a second owner promotion** of `ba97a8f`, then re-run the 23-route matrix.

## 5. Release checklist (now proven end-to-end once)
1. Identify release commit → 2. tests → 3. Preview → 4. route/API matrix (**SPA matrix must run post-promotion too — Preview is SSO-protected, cannot probe anonymously**) → 5. frontend/backend compat → 6. record deployment ID → 7. owner promotes → 8. **post-promotion smoke (mandatory, this task)** → 9. preserve rollback deployment (`isRollbackCandidate`).

## 6. Acceptance
- [x] Production vs repo differences documented (prod `46392a5`; branch HEAD `ba97a8f`)
- [x] Deployment identities recorded (above)
- [x] Sync API verified on Production (200 post-fix)
- [x] Release checklist exists (§5)
- [ ] SPA matrix green in production — **pending second promotion**
- [x] No unauthorized production changes by the agent (promotion was owner's; code fixes pushed to branch)

## 7. Remaining risks / next
- Second promotion of `ba97a8f` required; until then deep links 404 in production (workaround: navigate from `/`).
- Services-mode `path` semantics verified only by Vercel build READY so far — proof = post-promotion matrix.
- Rollback: redeploy `dpl_3LSNFqRMGpB2x5CadwCsFGoJjLRt` or previous production (config-only/code revert minutes).

## 8. Approval history
Owner promoted once this turn (verified). Second promotion of `ba97a8f` awaits owner — agent does not promote.

## 9. Promotion rounds 3–5 (actual)

| Round | Promoted | Production SPA matrix after |
|---|---|---|
| 3 | `dcdeeb2` (= v2 `ba97a8f` config) via redeploy | 1/23 (sub-paths 404) |
| 4 | `9782e68` (v2' transforms) | 1/23 |
| 5 | `1c5b8a7` (v4 `path:"/"`) | 1/23 (`dpl_E12jEizTUPbwTRv7RxgNpWUxhZ73`) |

All services-mode variants failed identically — see `02_EFMS_001_ROUTING.md` §10. **v5 (`7bcf1b4`) exits services mode entirely** and passed **23/23 on Preview** (`dpl_3i7Me6FBEfzLQcqZ4gKHmS1PUqm8`); Preview authed API 500s only because env vars are production-targeted (correct-by-design; production has `DATABASE_URL`/`JWT_SECRET`).
**Next:** owner promotes v5 Preview `dpl_3i7Me6FBEfzLQcqZ4gKHmS1PUqm8` → agent runs production 23-route + authed smoke → closes EFMS-001/EFMS-004. Rollback candidate remains `dpl_E12jEizTUPbwTRv7RxgNpWUxhZ73`.

## 10. Closure (2026-12-15)
Owner promoted v5. Production verification: SPA **23/23** 200 html; login 200; `/api/health` + `/api/health/db` 200; `/api/sync/status` 200; `/api/projects/options` 200; unknown-API 404 json; JS asset 200. Only `/api/inventory` fails — externally (EFMS-003 tunnel 530 → 502 `MMS_UNAVAILABLE`), unrelated to deployment mode.
**EFMS-004: FIXED — VERIFIED.** Release procedure proven: Preview (share-link probe) → owner promote → production matrix. Rollback = redeploy prior production deployment.
