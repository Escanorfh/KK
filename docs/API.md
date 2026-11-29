# API Documentation (Draft)

## Status
Phase 1 skeleton only. Only health endpoint implemented.

## Base
- Local: `http://localhost:4000`
- Production: TBD (Vercel deployment)

## Implemented Endpoints

### `GET /api/health`
Returns service health.

Response:
```json
{
  "status": "ok",
  "service": "disbursement-api",
  "timestamp": "2026-..."
}
```

## Planned Endpoint Groups
- `/api/auth` - login, logout, session
- `/api/permits` - CRUD/search/filter
- `/api/reference-data` - projects/sectors/requesting entities/units
- `/api/audit` - audit log queries
- `/api/sync` - idempotent sync ingest/status
- `/api/excel` - import/export/template

## Conventions (PROPOSED)
- JSON request/response
- Arabic user-facing error messages where appropriate
- Standard error shape: `{ error: { code, message, details? } }`
- Auth required for private routes
- Idempotency keys for sync/create operations where needed
