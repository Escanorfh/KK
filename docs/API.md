# API (Phase 3)

## Base
- Local: `http://localhost:4000`
- Vercel: TBD (separate project or configured deployment)

## Conventions
- JSON responses
- Error shape: `{ "error": { "code": string, "message": string, "details?": any } }`
- Arabic user-facing messages where appropriate
- Auth: HTTP-only cookie `ds_session` (default) and/or `Authorization: Bearer <token>`
- Protected routes require valid, unexpired, unrevoked session and active user

## Endpoints

### GET /api/health
Public. Service liveness.
```json
{ "status":"ok", "service":"disbursement-api", "timestamp":"..." }
```

### GET /api/health/db
Public. PostgreSQL connectivity check.
- 200: `{ "status":"ok", "database":"connected", "timestamp":"..." }`
- 503: `{ "status":"error", "database":"disconnected", "error": { "code":"DB_UNAVAILABLE", ... } }`

### POST /api/auth/login
Public. Rate limited.
Body:
```json
{ "username":"string", "password":"string" }
```
Success 200: sets `ds_session` cookie and returns user/session/device context.
Failure 401: generic `INVALID_CREDENTIALS` message (does not reveal username existence).
Rate limit 429: `TOO_MANY_REQUESTS`.

### POST /api/auth/logout
Protected. Revokes current session and clears cookie.
Success 200: `{ "ok": true }`

### GET /api/auth/me
Protected. Returns current authenticated user/session/device.

### POST /api/devices/register
Protected. Registers/updates a device for the authenticated user.
Body:
```json
{
  "deviceUuid":"uuid",
  "deviceName":"string",
  "platform":"string",
  "appVersion":"string"
}
```
- 200: device registered/updated
- 409: `DEVICE_CONFLICT` if device UUID belongs to another user
- 401: unauthenticated

## Reference Data Endpoints (Protected)
Base: `/api/reference-data/:type` where `:type` is `projects | sectors | requesting-entities | units`

- `GET /api/reference-data/:type?includeInactive=true|false` - list (default active+not-deleted)
- `POST /api/reference-data/:type` - create `{ name, isActive? }`
- `PUT /api/reference-data/:type/:id` - update `{ name?, isActive? }`
- `DELETE /api/reference-data/:type/:id` - soft delete/deactivate

## Permit Endpoints (Protected)
- `POST /api/permits` - create permit + items atomically
- `GET /api/permits` - list/filter (`q, permitNumber, projectId, sectorId, requestingEntityId, dateFrom, dateTo, limit, offset`)
- `GET /api/permits/:id` - permit detail with items
- `PUT /api/permits/:id` - update atomically; requires `version` for optimistic concurrency; 409 `VERSION_CONFLICT` on stale version
- `DELETE /api/permits/:id` - soft delete
- `GET /api/permits/:id/audit` - permit audit history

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

## Audit Endpoints (Protected)
- `GET /api/audit-logs?entityType=&entityId=&action=&limit=&offset=`

## Not Implemented Yet
- Sync, Excel endpoints, RBAC, public registration