# API (Phase 2)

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

## Not Implemented Yet
- Permits, items, reference data, audit viewer, sync, Excel endpoints