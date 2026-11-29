# نظام تسجيل ومتابعة أذونات الصرف وحركة البوابة

Digital Disbursement & Gate Movement Management System.

## Current Status

**Phase 3 (Core Business Modules) — implemented locally; pending external Wasmer deployment verification.**

Implemented:
- Phase 1 scaffold + Phase 2 auth/db foundation
- Migration `002_business_core.sql`: projects, sectors, requesting_entities, units, disbursement_permits, disbursement_items
- Reference data CRUD API/UI (projects/sectors/requesting entities/units) with soft delete/deactivate and audit
- Permit create/list/detail/update/soft-delete APIs with atomic permit+items transactions
- Optimistic concurrency (`version`) with 409 `VERSION_CONFLICT`
- Audit logging for permit create/update/delete and reference data changes (before/after snapshots in metadata)
- Arabic RTL web UI: Login, Dashboard, New Permit, Data View, Reference Data, Audit History
- Permit form behaviors: 2 initial rows, add/remove rows, Tab from permit number to first item name, notes skipped in tab nav, Shift+Enter submit, duplicate submit guard, clear permit number on create success, date/sector persistence, default requesting entity `ورشة الموقع` when present
- API tests (Vitest/Supertest) covering Phase 2 + Phase 3 acceptance scenarios

Not implemented yet: SQLite offline storage, sync/outbox/conflict UI, Excel import/export, production deployment.

## Prerequisites
- Node.js >= 20 (tested with Node 22.x)
- npm >= 10
- Git
- PostgreSQL for local integration tests/migrations (or provide `DATABASE_URL` to an isolated test DB)

## Setup
```bash
npm install
copy .env.example .env
# fill required values (no secrets in git)
```

## Key Commands
```bash
# Build/typecheck
npm run typecheck --workspaces --if-present
npm run build --workspaces --if-present

# Run API (dev)
npm run dev:api

# Run web (dev)
npm run dev:web

# DB migrations (requires DATABASE_URL)
npm run db:migrate -w @disbursement/api

# Bootstrap initial admin (requires ADMIN_BOOTSTRAP_* env vars)
npm run db:bootstrap-admin -w @disbursement/api

# API tests (requires isolated PostgreSQL DATABASE_URL)
npm test -w @disbursement/api
```

## Environment
See [.env.example](.env.example). Never commit real secrets. Never put DB/auth secrets in `NEXT_PUBLIC_*`.

## Documentation
- [ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [DATABASE.md](docs/DATABASE.md)
- [API.md](docs/API.md)
- [OFFLINE_SYNC.md](docs/OFFLINE_SYNC.md)
- [DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [SECURITY.md](docs/SECURITY.md)

## Deployment
Planned: Vercel (web/api) + Wasmer (PostgreSQL) + Electron Windows installer. No deployment performed. No credentials included.