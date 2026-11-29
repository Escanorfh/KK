# API (Phase 4)

## Base
- Local: `http://localhost:4000`
- Vercel: TBD (separate project or configured deployment)

## Conventions
- JSON responses.
- Error shape: `{ "error": { "code": string, "message": string, "details?": any } }`.
- Arabic user-facing messages where appropriate.
- Auth: HTTP-only cookie `ds_session` (default) and/or `Authorization: Bearer <token>`.
- Protected routes require valid, unexpired, unrevoked session and active user.
- Sync endpoints additionally require an authenticated device owned by the current user.

## Endpoints

### GET /api/health
Public. Service liveness.

### GET /api/health/db
Public. PostgreSQL connectivity check. Returns 503 with `DB_UNAVAILABLE` when disconnected.

### POST /api/auth/login
Public. Rate limited.
Body:
```json
{ "username":"string", "password":"string" }
```
Success 200: sets `ds_session` cookie and returns:
```json
{
  "token": "raw-session-token",
  "user": { "id":"uuid", "username":"...", "displayName":"...", "role":"...", "status":"active" },
  "session": { "id":"uuid", "expiresAt":"..." },
  "device": { "id":"uuid", "deviceUuid":"uuid", "deviceName":"...", "platform":"...", "appVersion":"..." } | null
}
```
`token` is returned so the Electron desktop main process can store it in OS secure storage for sync; web continues using HTTP-only cookie. Failure 401: generic `INVALID_CREDENTIALS`. Rate limit 429: `TOO_MANY_REQUESTS`.

### POST /api/auth/logout
Protected. Revokes current session and clears cookie. Returns `{ "ok": true }`.

### GET /api/auth/me
Protected. Returns current authenticated user/session/device.

### POST /api/devices/register
Protected. Registers/updates a device for the authenticated user.
Body:
```json
{ "deviceUuid":"uuid", "deviceName":"string", "platform":"string", "appVersion":"string" }
```
200 registered/updated; 409 `DEVICE_CONFLICT` if UUID belongs to another user.

## Reference Data Endpoints (Protected)
Base: `/api/reference-data/:type` where `:type` is `projects | sectors | requesting-entities | units`.

- `GET /api/reference-data/:type?includeInactive=true|false`
- `POST /api/reference-data/:type` body `{ name, isActive? }`
- `PUT /api/reference-data/:type/:id` body `{ name?, isActive? }`
- `DELETE /api/reference-data/:type/:id` soft delete/deactivate

## Permit Endpoints (Protected)
- `POST /api/permits` - create permit + items atomically.
- `GET /api/permits` - list/filter (`q, permitNumber, projectId, sectorId, requestingEntityId, dateFrom, dateTo, limit, offset`).
- `GET /api/permits/:id` - permit detail with items.
- `PUT /api/permits/:id` - update atomically; requires `version`; 409 `VERSION_CONFLICT` on stale version.
- `DELETE /api/permits/:id` - soft delete.
- `GET /api/permits/:id/audit` - permit audit history.

### Permit Create/Update Body
```json
{
  "permitNumber":"string",
  "permitDate":"YYYY-MM-DD",
  "projectId":"uuid",
  "sectorId":"uuid|null",
  "requestingEntityId":"uuid",
  "notes":"string|null",
  "version": 1,
  "items":[{"itemName":"string","quantity":1.5,"unitId":"uuid|null","unitText":"string|null","notes":"string|null"}]
}
```
`version` is required for update.

## Sync Endpoints (Protected, device-authorized)

### POST /api/sync/push
Uploads a bounded batch of outbox operations. Each operation is idempotent by `(user_id, device_id, idempotency_key)`.

Body:
```json
{
  "deviceId":"uuid",
  "operations":[
    {
      "operationId":"uuid",
      "idempotencyKey":"string",
      "entityType":"disbursement_permit",
      "entityId":"uuid",
      "operationType":"create|update|delete",
      "baseVersion": 1,
      "payload": { },
      "occurredAt": "ISO-8601 optional"
    }
  ]
}
```
Rules:
- `operations`: min 1, max 100.
- Device must be registered and active for the authenticated user; else 403 `DEVICE_NOT_AUTHORIZED`.
- Validation failure: 400 `VALIDATION_ERROR`.
- Per-operation results are returned; batch can have partial success.

Success 200:
```json
{
  "results":[
    {
      "operationId":"uuid",
      "idempotencyKey":"string",
      "status":"succeeded|conflict|failed",
      "code":"VERSION_CONFLICT|VALIDATION_ERROR|NOT_FOUND|INVALID_REFERENCE|UNSUPPORTED_ENTITY|UNSUPPORTED_OP",
      "message":"...",
      "entityId":"uuid",
      "serverVersion": 2,
      "serverPermit": { "...permit detail..." }
    }
  ]
}
```
Conflict behavior: stale `baseVersion` returns `status:"conflict"`, `code:"VERSION_CONFLICT"`, and current `serverPermit` snapshot. No silent overwrite.

### GET /api/sync/pull
Returns changed reference data and permits since cursor. Intended for bounded polling/retry by desktop client.

Query:
- `cursor` integer >= 0, default 0
- `limit` integer 1..200, default 100
- `deviceId` optional UUID; if provided, must be registered/active for current user.

Success 200:
```json
{
  "data": {
    "cursor": 0,
    "nextCursor": 42,
    "hasMore": false,
    "permits": [ { "id":"uuid", "version":2, "sync_seq": 42, "items?":false, "...": "..." } ],
    "items": [ { "id":"uuid", "permit_id":"uuid", "line_number":1, "...":"..." } ],
    "referenceData": {
      "projects": [],
      "sectors": [],
      "requesting_entities": [],
      "units": []
    }
  }
}
```
Cursor semantics: unified feed ordered by global `sync_seq` across tracked tables. Client must advance checkpoint only after successful local apply. Replaying from same cursor is safe.

## Audit Endpoints (Protected)
- `GET /api/audit-logs?entityType=&entityId=&action=&limit=&offset=`

## Not Implemented Yet
- Excel endpoints
- RBAC / fine-grained permissions
- Public registration
- Push notifications/WebSocket sync (not suitable for Vercel serverless)