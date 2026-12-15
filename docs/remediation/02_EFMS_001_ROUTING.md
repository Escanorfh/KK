# 02 — EFMS-001: SPA Deep-Link Routing (Task 01)

| Field | Value |
|---|---|
| **Severity** | CRITICAL |
| **Status** | FIXED — NOT YET VERIFIED on Preview (SSO-protected; local + config verification passed) |
| **Commits** | `345e004` fix(efms): repair SPA deep-link routing · `4dbd327` fix(efms): route /api-docs to frontend before API catch-all |
| **Branch** | `fix/efms-controlled-remediation` |
| **Production promoted?** | **No** (gate: Task 02 / owner approval) |

## 1. Original finding & audit evidence
Direct navigation to `/login`, `/select`, `/dashboard` returned Vercel **404 text/plain** while `/` returned 200 — verified live (curl + Playwright) in Phase 1/2. See `findings/EFMS-001-spa-deep-link-404.md`.

## 2. Current-state verification (this task, at HEAD `25c81c8` before fix)
- Re-probed production read-only: `/` 200 html; `/login` `/select` `/dashboard` `/day` 404 text/plain; `/api/health` 200 json; `/api/nonexistent-xyz` 404 json (API guard correct).
- Config inspected: root `vercel.json` services-mode rewrites were only `/api/(.*)` → backend and `/(.*)` → frontend service. The catch-all in services mode does **not** serve sub-paths as SPA fallback on this deployment (root path only in practice).
- `frontend/vercel.json` already carries the proven SPA rule (`/((?!api/).*) → /index.html`), but the production project is governed by the root services config, so it never applies to deep links.
- `frontend/dist/_redirects` (`/* /index.html 200`, from `public/_redirects`) is a Netlify-style file — inert on Vercel; left untouched.
- Frontend routes enumerated from `App.tsx` (23 paths incl. `/` and `*`).

## 3. Root cause
Services-mode catch-all `/(.*)` → `{service:"frontend"}` matches the root document only; unmatched sub-paths fall through to Vercel platform 404 instead of the frontend service's `index.html`. Secondary trap discovered during verification: the frontend route **`/api-docs` starts with `/api`**, so the `/api/(.*)` → backend rule would swallow it (confirmed locally: vite preview proxy errored on `/api-docs`).

## 4. Implementation (smallest compatible change, config-only)
File: `vercel.json` (root) only. Rewrites order now (24 rules):
1. `/api-docs` → frontend *(must precede the API rule)*
2. `/api/(.*)` → backend
3. Explicit frontend routes (all 22 non-root `App.tsx` paths): `/login`, `/select`, `/dashboard`, `/day`, `/data-day`, `/work`, `/data-work`, `/faults`, `/oil-alerts`, `/oil-consumptions`, `/equipment`, `/equipment/new`, `/transfers`, `/repair-orders`, `/need-requests`, `/inventory`, `/review`, `/tracking-modes`, `/projects`, `/users`, `/data-management`
4. `/(.*)` → frontend (catch-all last, preserves root + any future route)

No frontend routing redesign; no other config touched (headers/crons/services unchanged). Diff: `345e004` (+132 lines), `4dbd327` (move `/api-docs` before API rule; de-duplicated).

## 5. Tests actually executed
| Check | Result |
|---|---|
| `vercel.json` parses; 24 rewrites; API rule immediately after `/api-docs`; catch-all last; every App route explicitly listed | ✅ PASS (programmatic assertion) |
| Local `vite preview` SPA fallback (mirrors index-serving semantics of the frontend service) | 22/23 routes 200 html; `/api-docs` 500 **locally** because vite's dev proxy `/api` intercepts it (ECONNREFUSED to absent local backend) — this local artifact is precisely why `/api-docs` was moved before `/api/(.*)` in Vercel rewrites; Vercel has no such proxy |
| Main JS asset resolves with correct content type (local preview) | ✅ `index-*.js` 200 `text/javascript` |
| Preview deployment build (Vercel) for `345e004` and `4dbd327` | ✅ READY (`dpl_…` ×2) — build green |
| Preview route matrix over HTTP | ⚠️ **BLOCKED**: Preview URLs redirect 302 → Vercel SSO login (deployment protection); cannot probe anonymously. Requires owner-authenticated check or promotion-time verification |
| Production route matrix | Still 404 by design (not promoted — Task 02 gate) |

Authenticated navigation/refresh test: cannot run until Preview is accessible or promoted — recorded honestly as pending, not claimed.

## 6. Acceptance criteria (per Execution Plan §4.4)
- [x] All supported SPA routes have an explicit frontend rewrite (config-verified)
- [x] API rewrite ordering preserved; `/api-docs` shadowing fixed
- [x] Preview builds succeed
- [ ] Preview route matrix passes over HTTP — **BLOCKED (SSO)**, to verify at promotion smoke (Task 02)
- [ ] Refresh on nested routes in a clean browser — pending promotion smoke

**Status: FIXED — NOT YET VERIFIED** (honest label; do not read as production-fixed).

## 7. Git diff summary
`vercel.json` only (+138/−6 across both commits). No source, schema, or dependency changes. Pre-existing dirty `frontend/build/icon.png` remains unstaged/untouched.

## 8. Remaining risks
- Vercel services-mode rewrite semantics for explicit paths are strongly indicated (root worked via the same destination form) but the sub-path behaviour can only be proven post-promotion (or via an authenticated Preview session).
- Future frontend routes must be added to the explicit list (catch-all is the safety net, verified last).
- Rollback: revert `345e004`+`4dbd327` or redeploy prior production deployment — config-only, minutes.

## 9. Approval history
- Task 00 baseline: verified (281/281 backend, build green).
- Task 01 implementation: local/config verification passed; **Production promotion requires owner approval (Task 02)** — not requested/executed here.
