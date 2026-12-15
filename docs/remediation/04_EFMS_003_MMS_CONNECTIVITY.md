# 04 — EFMS-003: MMS Connectivity (Task 03)

| Field | Value |
|---|---|
| **Severity** | HIGH |
| **Status** | **BLOCKED — EXTERNAL INFRASTRUCTURE** (Cloudflare Tunnel 530; EFMS side verified correct) |
| **EFMS code changed?** | No — diagnosis + verification only |
| **Production writes?** | None (read-only GET probes with the owner's test account) |

## 1. Original finding
MMS (Managers system) unreachable via its Cloudflare Tunnel → HTTP 530. Affected EFMS surfaces: project inventory, managers-room sector linking, need-requests and repair-order outbound sync.

## 2. Integration map (verified in current source)
Single client: `backend/src/utils/managers.ts` — `config()` validates `MANAGERS_API_URL` (must end `/api`) + `MANAGERS_API_TOKEN` (names only in errors, never values); `request()` uses `Authorization: Bearer [REDACTED]`, 20s timeout, and maps every failure to a typed `ManagersApiError` (401 → token-config message; other non-OK → `502` with upstream status preserved; network/timeout → `502`).
Consumers:
- `modules/inventory/*` → `GET /storages`, `/storages/{id}/balance`, `/storages/search-item` (flexible envelope parsing; partial storage failure → warning, total failure → throw)
- `modules/sectors/sector.service.ts` (`getManagersRooms`) → rooms/sectors lookup with explicit `warning` on failure
- `modules/need-requests`, `modules/repair-orders`, `modules/review`, `modules/equipments` → outbound create/sync paths using the same client

## 3. EFMS-side defect check (this task)
- Error translation is correct: inventory controller maps upstream **530/503 → `MMS_UNAVAILABLE`**, 401 → `MMS_AUTH_FAILED`, timeouts → `MMS_TIMEOUT`; never fabricates empty/mock inventory.
- Sectors endpoint degrades gracefully: HTTP 200 with `remoteProject:null, rooms:[], warning:"…HTTP 530…"` — surfaced to the user, not hidden.
- Config validation (`/api` suffix) prevents the classic misconfig (bare host → upstream 404 misread as outage).
- **No additional EFMS-side defect found.** The 530 body text ("The host is configured as a Cloudflare Tunnel, but Cloudflare is currently unable to reach it") originates at Cloudflare's edge and proves the request left EFMS correctly and died at the tunnel→origin hop.

## 4. Live evidence (2026-12-15, read-only, production)
| Probe | Result |
|---|---|
| `GET /api/inventory?projectId=8` (authed) | **502 `MMS_UNAVAILABLE`** — HTTP 530 tunnel message |
| `GET /api/sectors/managers-rooms?projectId=8` (authed) | 200 with `warning` (same 530 text), `remoteProject:null` |
| `GET /api/sectors?projectId=8` (authed) | 200 (local data unaffected) ✅ |

## 5. Handoff for the MMS infrastructure owner (exact ask)
1. Restore the Cloudflare Tunnel → MMS origin (tunnel service/connector on the origin host is down or its config changed).
2. Acceptance check from that side: the public MMS hostname answers with the app's own JSON (not a Cloudflare error page; no 530).
3. Then ping EFMS owner: we re-run §4 probes + one staging inventory read to confirm end-to-end (rooms, balances, empty-state, upstream-failure rendering).

## 6. Validation plan when unblocked (no prod writes)
- `GET /api/inventory?projectId=<test>` → 200 with real storages or explicit empty state; unknown item search behaves.
- `GET /api/sectors/managers-rooms?projectId=<test>` → `remoteProject` non-null, warning null.
- Need-request/repair sync buttons exercised only in staging (they write to MMS).

## 7. Acceptance
- [x] Root cause documented (external tunnel→origin; EFMS client correct)
- [x] External ownership & blocker identified
- [x] EFMS error handling verified correct (no mock data, stable codes, warnings surfaced)
- [ ] Recovery verification — **pending external fix**

## 8. Remaining risks
- Historical embedded token (pre-`8519376` bundles/history) still needs rotation at MMS — owner action, unrelated to the tunnel.
- Until recovery, inventory page shows an explicit unavailable state (by design — never fake data).

## 9. Approval history
Diagnosis-only task per Execution Plan §6. No tunnel/DNS/credential changes attempted (out of authority).
