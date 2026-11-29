# نظام تسجيل ومتابعة أذونات الصرف وحركة البوابة

Digital Disbursement & Gate Movement Management System.

## Current Status

**Phase 2 (Database & Authentication) — implemented locally; pending external Wasmer deployment verification.**

Implemented:
- Monorepo scaffold (web/api/desktop/packages)
- PostgreSQL client, migration runner, migration tracking
- Initial auth schema: `users`, `devices`, `sessions`, `audit_logs`
- Auth API: login/logout/me, session cookie + Bearer support, rate limiting, protected routes
- Device registration endpoint
- Bootstrap admin script (idempotent, env-based)
- API tests (vitest/supertest) for DB config, migrations, auth, sessions, devices, bootstrap

Not implemented yet: permit/business modules, SQLite offline storage, sync, Excel, production deployment.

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