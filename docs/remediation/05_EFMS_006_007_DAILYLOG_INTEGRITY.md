# 05 — EFMS-006 + EFMS-007: Daily-Log Integrity (Task 04)

| Field | Value |
|---|---|
| **Severity** | MEDIUM + MEDIUM |
| **Status** | FIXED — NOT YET VERIFIED (unit/source-guard suite green; end-to-end DB verification pending staging) |
| **Commit** | `9a520e8` fix(efms): enforce daily-log update integrity (EFMS-006 sequential-day + EFMS-007 effective-dated snapshot) |
| **Approved policy** | EFMS-007 Option A (effective-dated snapshot refresh on equipment change; no historical backfill) |

## 1. Current-state verification (at `2d0abf8`, before fix)
- `dailylog.service.ts:update()` — on date/equipment change it checked only the same-day 409 conflict (`NOT:{id}`) and meter monotonicity. **No sequential-day check** → a date move could jump over missing days (EFMS-006 confirmed).
- `update()` never wrote snapshot fields → changing `equipmentId` kept the old equipment's project/sector/codes in the denormalized snapshot (EFMS-007 confirmed).
- `save()` create path already had both invariants (`assertNoMissingDay`, same-day 409, `captureContext` via `resolveEquipmentAssignmentAtDate`).
- `review.service` approval path uses `createApproved()` (create-only, same-day 409) — no update path to patch there; invariant consistency preserved.

## 2. Implementation (smallest correct change — `update()` only + helper generalization)
File: `backend/src/modules/dailylogs/dailylog.service.ts`
1. `assertNoMissingDay(equipmentId, date, excludeId?, db?)` — gained an optional self-exclusion (`NOT:{id:excludeId}`) and injectable `db`; create-path call sites unchanged (optional params).
2. In `update()`, inside the existing `dateChanged || equipmentChanged` guard, after the 409 check: `await assertNoMissingDay(equipmentId, date, id)` — creation invariant now applies to moves; value-only same-day edits are untouched.
3. EFMS-007: when `equipmentChanged`, refresh the snapshot via the same `captureContext(equipmentId, date, equipment)` used at creation → `resolveEquipmentAssignmentAtDate` (effective assignment on the **record date**, never blindly the current project) + project/sector names + equipment code/name. Spread as `...snapshotPatch` into the same `prisma.dailyLog.update` call (single transaction-less update, atomic for this row). Without an equipment change the historical snapshot is preserved verbatim. Scope checks (existing + new equipment) already preceded this and are unchanged.
No schema/migration changes. No historical records touched.

## 3. Tests actually executed
New `dailylog.update.test.ts` (7 tests, wired into `npm test`):
- EFMS-006 wiring: sequential-day assertion called with self-exclusion inside the move guard; happens after the 409 check.
- EFMS-007 wiring: `captureContext` called only under `equipmentChanged`; empty patch otherwise (historical snapshot preserved).
- EFMS-007 pure resolver semantics (`selectTransferAssignmentAtDate`, the exact core `captureContext` uses): before transfer effective date → "from" assignment even though equipment now sits in the target project; on/after → "to"; no transfers → current assignment.
Suite: **289/289 pass** (282 baseline + 7 new), `tsc --noEmit` clean. Baseline re-run before editing: 282/282.

**Not executed (honest limits):** full end-to-end cases from Execution Plan §7.5 (valid/invalid date moves against a live DB, meter regression on move, report grouping after refresh, review-approved flows against DB) — the unit environment has no database and `update()` is bound to the global prisma client. These require a staging DB. Recorded as pending verification, not claimed.

## 4. Acceptance criteria
- [x] Date/equipment move cannot bypass creation sequential-day rules (code + wiring tests)
- [x] Same-day duplicate still 409; same-date value-only edits unaffected
- [x] Meter monotonicity unchanged (existing check, untouched)
- [x] Equipment change refreshes snapshot from effective-dated assignment in the same update
- [ ] DB-backed move/refresh scenarios (§7.5 matrix) — **pending staging**
- [x] Full backend suite green (289/289), tsc clean
- [x] No migration; no historical backfill

**Status: FIXED — NOT YET VERIFIED** (staging DB pass pending; production promotion is owner's).

## 5. Git diff summary
`dailylog.service.ts` (+28/−3), new `dailylog.update.test.ts`, `backend/package.json` test wiring. Pre-existing dirty `frontend/build/icon.png` untouched/unstaged.

## 6. Remaining risks
- A date move to an *earlier* date with no earlier record passes the sequential check (same semantics as creation: first record accepts any date) — consistent by design, noted for staging verification.
- `createApproved()` still does not call `assertNoMissingDay` (review-approved creations) — pre-existing behaviour, out of this task's scope; flagged for owner awareness.
- Rollback: revert `9a520e8` (code-only).

## 7. Approval history
Owner approved EFMS-007 Option A (Execution Plan §13). Implementation on branch only; **no production promotion performed by the agent**.
