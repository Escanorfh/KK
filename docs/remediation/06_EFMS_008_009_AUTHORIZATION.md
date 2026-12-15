# 06 — EFMS-008 + EFMS-009: Authorization Hardening (Task 05)

| Field | Value |
|---|---|
| **Severity** | LOW + LOW |
| **Status** | FIXED — NOT YET VERIFIED (unit + source-guard green; live two-user matrix needs staging accounts) |
| **Commit** | `3a20256` fix(efms): scope sector equipment counts (EFMS-008) and enforce transfer cancel ownership (EFMS-009) |
| **Approved policies** | EFMS-008 Option A (shared sectors stay visible; counts scoped); EFMS-009 Option A (requester OR ROOT/ADMIN) |

## 1. Current-state verification (at `617d265`, before fix)
- **EFMS-008:** `sector.service:list()` used an unfiltered `_count.equipment` and called `lastDayEquipmentCounts()` **with no scope** — although that helper already accepts and honours `scopeOr(scope)`, the sector list never passed it. Any scoped user (e.g. project 8) saw fleet-wide sector totals (live: sector 1 `_count.equipment=537` vs. its scoped view).
- **EFMS-009:** `POST /transfers/:id/cancel` required only authentication; `cancel()` checked project scope but **not ownership** — any authenticated user whose scope touched the transfer's from/to project could cancel another user's PENDING request. Approve/reject already require ROOT/ADMIN at the route.

## 2. Implementation
**EFMS-009** (`transfer.service.ts` + `transfer.controller.ts`):
- New pure guard `canCancelTransfer({submittedById, actorId, actorRole, scope, fromProjectId, toProjectId})`: ROOT/ADMIN may cancel any PENDING request; anyone else only their own (`submittedById === actorId`); the pre-existing project-scope condition remains as an additional gate for non-admins.
- `cancel()` now takes `actorRole` (controller passes `req.user.role`); non-PENDING still 409; audit log (`CANCEL` with actor `userId`) unchanged; approve/reject untouched.
- Note: GPS has `scope=null` but is **not** ROOT/ADMIN, so under the approved policy GPS can cancel only its own requests. Flagged here for owner awareness (GPS surface policy remains an open decision generally).

**EFMS-008** (`sector.service.ts:list()`):
- `_count.equipment` is now filtered when a scope exists: `{ where: { OR: [{projectId:{in: scope}}, {projectId: null}] } }` — same null-project visibility policy as the rest of the system (unchanged per plan §8.2.4); unscoped (ROOT/ADMIN/GPS) keeps the global count exactly as before.
- `lastDayEquipmentCounts(scope)` now receives the scope (was called bare) — last-day counters likewise stop aggregating out-of-scope equipment.
- Shared-sector visibility via `ProjectSector`, pagination/ordering, and the legacy-project hiding are untouched. `remove()`'s internal reference counts are a deletion guard, not a user-facing count — intentionally unchanged.

## 3. Tests actually executed
New `transfer.authorization.test.ts` (9 tests, wired into `npm test`):
- EFMS-009 matrix on the pure guard: owner ✓ · same-project colleague ✗ · MANAGER colleague ✗ · ROOT ✓ · ADMIN ✓ · GPS (non-owner) ✗ · owner outside scope ✗ · destination-project scope path ✓.
- EFMS-008 source guards: scoped `_count` filter shape; `lastDayEquipmentCounts(scope)` call; `scope=null` keeps global `true`.
Suite: **298/298 pass** (289 baseline + 9), backend `tsc` clean, frontend `tsc` clean. Baseline re-run before editing: 289/289.

**Not executed (honest limits):** live two-user HTTP matrix (disjoint scopes, shared sector counts per user, cross-user cancel over HTTP) — needs staging accounts + DB; production probing of cancel would be a write and is prohibited. Recorded as pending staging verification.

## 4. Acceptance criteria
- [x] Sector counts computed only from the requester's authorized projects (+ existing null-project policy); ROOT/ADMIN behaviour preserved
- [x] Requester OR ROOT/ADMIN can cancel PENDING; others get the established 404 authorization error; non-PENDING keeps 409; audit captures actor
- [ ] Live two-role matrix — **pending staging**
- [x] Full suite green (298/298), type checks clean, no schema changes

**Status: FIXED — NOT YET VERIFIED.**

## 5. Git diff summary
`sector.service.ts` (+13/−2), `transfer.service.ts` (+41/−1), `transfer.controller.ts` (role pass-through), new authorization test, `backend/package.json` wiring. Pre-existing dirty `frontend/build/icon.png` untouched.

## 6. Remaining risks
- Null-project equipment remains counted for scoped users (deliberate, pre-existing policy — its separate review stays open).
- GPS cancel capability follows the approved text literally (own requests only despite null scope); if the owner intends GPS to behave like ROOT here, that's a policy tweak in `canCancelTransfer` (one line) — not silently changed.
- Rollback: revert `3a20256` (code-only).

## 7. Approval history
Owner approved EFMS-008/009 Option A (Execution Plan §13). Branch only; no production promotion by the agent.
