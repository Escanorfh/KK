# API (Phase 5)

## Base
- Local: `http://localhost:4000`
- Vercel: TBD (separate project or configured deployment)

## Conventions
- JSON responses except explicit file downloads (Excel `.xlsx`).
- Error shape: `{ "error": { "code": string, "message": string, "details?": any } }`.
- Arabic user-facing messages where appropriate.
- Auth: HTTP-only cookie `ds_session` (default) and/or `Authorization: Bearer <token>`.
- Protected routes require valid, unexpired, unrevoked session and active user.
- Sync endpoints additionally require an authenticated device owned by the current user.
- Cookie-authenticated `POST/PUT/PATCH/DELETE` requests must be same-origin or from an allow-listed first-party origin (`CORS_ORIGIN` / optional `CSRF_ALLOWED_ORIGINS`); cross-site requests are rejected with `CSRF_FORBIDDEN`. Bearer-authenticated native clients are not subject to cookie CSRF checks.
- Permits, audit, Excel history/export and reports are scoped to the authenticated user's own records.
- Excel import uploads are multipart/form-data with field name `file`, max 5MB, `.xlsx` only.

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

### GET /api/users
Protected. Returns minimal user list for report filters:
```json
{ "data": [{ "id":"uuid", "displayName":"..." }] }
```
No passwords, hashes, or raw tokens are returned.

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

## Excel Endpoints (Protected)
See [EXCEL_IMPORT_EXPORT.md](EXCEL_IMPORT_EXPORT.md) for template schema, validation rules, and workflow.

### GET /api/excel/template
Downloads stable Arabic template `v1` as `.xlsx`. Sheet: `بيانات_الأصناف`; second sheet `تعليمات` documents the schema.

### POST /api/excel/import/preview
Multipart fields:
- `file` (required, `.xlsx`, <=5MB)
- `operationId` (optional UUID; server-generated when omitted)

Returns `{ "data": Preview }` with:
```json
{
  "operationId":"uuid",
  "templateVersion":"v1",
  "fileName":"string",
  "fileHash":"sha256-hex",
  "totalRows":0,
  "validPermitCount":0,
  "invalidRowCount":0,
  "errors":[{"rowNumber":2,"field":"المشروع","message":"..."}],
  "validPermits":[],
  "warnings":[]
}
```
Preview is read-only: it never inserts permits or reference data. A group with any invalid row is rejected as a whole; `invalidRowCount` includes every row in rejected groups.

Errors: `FILE_REQUIRED`, `INVALID_FILE_TYPE`, `INVALID_EXCEL`, `FILE_TOO_LARGE`.

### POST /api/excel/import/commit
Multipart fields:
- `file` (same uploaded workbook)
- `operationId` (UUID from preview)
- `mode` (`cancel` | `import_valid`)

The server reparses the file, then:
- `cancel`: records history and audit only; writes no permits.
- `import_valid`: inserts only valid permit groups in one transaction, records history/audit, and returns created permit IDs.

Success result:
```json
{
  "data": {
    "operationId":"uuid",
    "status":"committed|cancelled|failed",
    "totalRows":0,
    "validPermitCount":0,
    "invalidRowCount":0,
    "acceptedPermitCount":0,
    "rejectedRowCount":0,
    "errors":[],
    "createdPermitIds":[]
  }
}
```
Duplicate committed `operationId` returns 409 `DUPLICATE_IMPORT`. Imports create new permits only; there is no Excel update/overwrite path. User and device attribution come from the authenticated session, never from workbook cells.

### GET /api/excel/import/history?limit=50&offset=0
Returns `{ "total": number, "data": ImportOperation[] }`. `limit` is clamped to 1..200. Records include status, counts, file name/hash, template version, user display name, and completion time.

### GET /api/excel/export/permits
Query filters: `projectId`, `sectorId`, `requestingEntityId`, `dateFrom`, `dateTo` (all optional; IDs must be UUIDs, dates `YYYY-MM-DD`). Downloads Arabic `.xlsx`. Soft-deleted permits are excluded. Exports are bounded to 10,000 rows and text cells beginning with `=`, `+`, `-`, `@`, tab, or CR are prefixed with `'` to prevent formula execution in spreadsheet applications.

## Report Endpoints (Protected)

### GET /api/reports/permits
Query filters: `dateFrom`, `dateTo`, `projectId`, `sectorId`, `requestingEntityId`, `creatorId` (all optional; IDs must be UUIDs, dates `YYYY-MM-DD`).

Returns `{ "data": Report }` with:
- `filters` - echoed filters
- `totalPermits` - count of non-deleted permits matching filters
- `byProject`, `bySector`, `byRequestingEntity` - `{ id, name, permit_count }[]`
- `topItemNames` - `{ item_name, occurrence_count }[]` (max 20)
- `quantityByUnit` - `{ unit_id, unit_name, total_quantity, item_count }[]`
- `dailyCounts` - `{ period, permit_count }[]` (max 31 days)
- `monthlyCounts` - `{ period, permit_count }[]` (max 24 months)
- `notes` - Arabic notes explaining that quantities are aggregated only within the same registered unit and never mixed across units.

In desktop mode the UI prefers this REST report when online; when offline or the server is unreachable it falls back to a local IPC report over SQLite and shows `isLocal: true` with a warning that data may be incomplete until sync.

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
Conflict behavior: stale `baseVersion` returns `status:"conflict"`, `code:"VERSION_CONFLICT"`, and current `serverPermit` snapshot. No silent overwrite. A create with an existing entity ID under a different idempotency key returns `status:"conflict"`, `code:"ENTITY_EXISTS"`, and never overwrites the existing record. Update/delete are owner-scoped; another user's permit returns `NOT_FOUND`. Concurrent duplicate pushes return the single stored idempotency result.

### GET /api/sync/pull
Returns changed reference data and permits since cursor. Intended for bounded polling/retry by desktop client.

Query:
- `cursor` integer >= 0, default 0
- `limit` integer 1..200, default 100
- `deviceId` required UUID; must be registered, active and owned by the current user.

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

Excel import actions are immutable audit events: `import.started`, `import.committed`, `import.cancelled`, `import.failed`, plus `permit.created` with `source: "excel_import"`.

## Not Implemented Yet
- RBAC / fine-grained permissions
- Public registration
- Push notifications/WebSocket sync (not suitable for Vercel serverless)
- Excel-based permit overwrite/update workflow (imports create new permits only)
