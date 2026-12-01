# نظام تسجيل ومتابعة أذونات الصرف وحركة البوابة

Digital Disbursement & Gate Movement Management System.

## Current Status

**Phase 6 (Production Hardening & Deployment Readiness) — local hardening implemented; pending external Wasmer/Vercel/Windows packaging verification.**

Implemented:
- Phase 1 scaffold, Phase 2 auth/database foundation, Phase 3 business modules, Phase 4 offline sync
- Migration `004_imports.sql`: durable import operation history with explicit operation IDs and duplicate protection
- Arabic RTL Excel Center: template download, validate/parse/preview, separate valid/invalid rows, explicit confirmation, valid-only import or cancel, final summary, import history, filtered export
- Commit safety: server reparses the uploaded file, commits permits/items/history/audit in one transaction, preserves authenticated user and device attribution, rejects duplicate committed operation IDs, creates new permits only (never overwrites)
- Operational reports: totals and counts by project, sector, requesting entity, top item names, quantity by unit, daily and monthly counts; quantities are aggregated only within the same registered unit
- Offline desktop Excel: local preview/commit/export/history backed by SQLite and the Outbox, with local-only/pending-sync states; no offline reference-data administration
- Security: authenticated endpoints, 5MB upload limit, `.xlsx` extension + MIME + ZIP signature checks, malformed workbook rejection, no formula execution on import, formula-injection-safe export, bounded large exports
- Phase 6 hardening: CSRF/origin checks, owner-scoped API and local reads, sync idempotency/concurrency/cross-account fixes, in-flight outbox protection, bounded DB connections/timeouts, serialized migrations, additive hardening migration `005_hardening.sql`, Electron navigation/permission restrictions, and reproducible local performance tests
- Tests: API (Vitest/Supertest against isolated PostgreSQL), desktop (Vitest against temporary SQLite), workspace typechecks, workspace builds

Not verified/deployed yet:
- Wasmer-hosted PostgreSQL connectivity (no credentials provided)
- Vercel deployment of web/API
- Electron Windows packaging and native-module runtime in target environment
- RBAC / fine-grained permissions and public registration

## Prerequisites
- Node.js >= 20 (tested with Node 22.x)
- npm >= 10
- Git
- PostgreSQL for local API integration tests/migrations (or provide `DATABASE_URL` to an isolated test DB)

## Setup
```bash
npm install
copy .env.example .env
# fill required values (no secrets in git)
```

## Key Commands
```bash
# Typecheck / build all workspaces
npm run typecheck
npm run build

# Full test suite (API tests need an isolated PostgreSQL DATABASE_URL)
npm test

# Individual test suites
npm test -w @disbursement/api
npm test -w @disbursement/desktop

# Run dev apps
npm run dev:api
npm run dev:web
npm run dev:desktop

# DB migrations (requires DATABASE_URL)
npm run db:migrate -w @disbursement/api

# Bootstrap initial admin (requires ADMIN_BOOTSTRAP_* env vars)
npm run db:bootstrap-admin -w @disbursement/api
```

## Environment
See [.env.example](.env.example). Never commit real secrets. Never put DB/auth secrets in `NEXT_PUBLIC_*`.

## Documentation
- [ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [DATABASE.md](docs/DATABASE.md)
- [API.md](docs/API.md)
- [EXCEL_IMPORT_EXPORT.md](docs/EXCEL_IMPORT_EXPORT.md)
- [OFFLINE_SYNC.md](docs/OFFLINE_SYNC.md)
- [DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [SECURITY.md](docs/SECURITY.md)
- [PHASE6.md](docs/PHASE6.md)

## Deployment
Planned: Vercel (web/api) + Wasmer (PostgreSQL) + Electron Windows installer. No deployment performed. No credentials included.
