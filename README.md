# نظام تسجيل ومتابعة أذونات الصرف وحركة البوابة

Digital Disbursement & Gate Movement Management System.

## Current Status

**Phase 1 (Foundation) — completed and locally verified.**

This repository currently contains the initial monorepo scaffold:
- `apps/web`: Next.js + React + TypeScript + Tailwind (Arabic RTL shell)
- `apps/api`: Express + TypeScript API skeleton (Vercel-compatible entrypoint)
- `apps/desktop`: Electron shell skeleton
- `packages/shared`, `packages/validation`, `packages/contracts`, `packages/database`: shared package skeletons
- Initial documentation and environment template

Core business modules, PostgreSQL migrations, authentication, offline sync, Excel, tests, and production hardening are **not yet implemented**.

## Monorepo Structure

```text
disbursement-system/
├── apps/
│   ├── web/        # Next.js web app
│   ├── api/        # Express API (Vercel serverless-compatible)
│   └── desktop/    # Electron desktop app
├── packages/
│   ├── shared/     # Shared types/constants
│   ├── validation/ # Zod schemas / validation
│   ├── database/   # DB client/migrations helpers
│   └── contracts/  # API contracts/types
├── database/
│   ├── migrations/
│   └── seeds/
├── docs/
└── scripts/
```

## Prerequisites

- Node.js >= 20 (tested with Node 22.x)
- npm >= 10
- Git
- PostgreSQL (for later phases; not required for current scaffold)
- SQLite (used by Electron in later phases)

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment template:
   ```bash
   copy .env.example .env
   ```
   Fill only required local values. Never commit real secrets.
3. Run web app:
   ```bash
   npm run dev:web
   ```
4. Run API:
   ```bash
   npm run dev:api
   ```
5. Build all workspaces:
   ```bash
   npm run build
   ```

## Environment Variables

See [.env.example](.env.example). Key variables:
- `DATABASE_URL` - PostgreSQL connection string (Phase 2+)
- `AUTH_SESSION_SECRET` - auth/session secret (Phase 2+)
- `NEXT_PUBLIC_API_URL` - web-to-API base URL (non-secret only)
- `CORS_ORIGIN` - allowed API origins

**Never place DB credentials or auth secrets in `NEXT_PUBLIC_*` variables.**

## Documentation

- [ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [DATABASE.md](docs/DATABASE.md)
- [API.md](docs/API.md)
- [OFFLINE_SYNC.md](docs/OFFLINE_SYNC.md)
- [DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [SECURITY.md](docs/SECURITY.md)

## Deployment (Planned)

- Web/API: Vercel (serverless-compatible; exact project layout documented in `docs/DEPLOYMENT.md`)
- Central DB: PostgreSQL on Wasmer
- Desktop: Electron Windows installer

No deployment has been performed yet. No credentials are included.

## License

Internal / TBD by project owner.
