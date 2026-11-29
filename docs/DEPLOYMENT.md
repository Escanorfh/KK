# Deployment Guide (Draft)

## Status
Draft - no deployment performed. No credentials included.

## Target
- Web/API: Vercel
- Central PostgreSQL: Wasmer
- Desktop: Electron Windows installer

## Vercel Constraints (Critical)
Vercel serverless instances are not persistent servers. Do not rely on in-memory state, local persistent files, long-running background workers, process-level queues, or persistent WebSocket servers.

## Planned Layout
**Option A (PROPOSED, to validate):** Separate Vercel projects
- `web` project: root `apps/web`
- `api` project: root `apps/api` (serverless functions)

**Option B:** Single project with careful routing/build config. Only if validated.

Document exact root directory and env vars per project before deployment.

## Environment Variables

### Web (Vercel project)
- `NEXT_PUBLIC_API_URL` - public API base URL
- `NEXT_PUBLIC_APP_ENV` - optional

### API (Vercel project)
- `DATABASE_URL` - PostgreSQL connection string (secret)
- `DATABASE_SSL` - true/false
- `DATABASE_POOL_MAX` - small pool for serverless
- `AUTH_SESSION_SECRET` - long random secret
- `CORS_ORIGIN` - web origin
- `NODE_ENV=production`

Never put secrets in `NEXT_PUBLIC_*`.

## PostgreSQL / Wasmer
- Use env-based config, TLS as required.
- Use serverless-compatible connection strategy; avoid excessive connections per invocation.
- Test real deployment compatibility. If Wasmer connectivity from Vercel is incompatible, document exact blocker and propose smallest compatible solution; do not silently change provider.

## Deployment Checklist (when ready)
- [ ] Build passes locally
- [ ] Tests pass
- [ ] Migrations tested on clean DB
- [ ] Env vars configured in Vercel
- [ ] API health endpoint works in production
- [ ] Auth works in production
- [ ] PostgreSQL connection verified
- [ ] CORS configured correctly
- [ ] No secrets in repo

## GitHub Upload Steps (when authorized)
1. `git add .`
2. `git commit -m "..."`
3. Create remote repo on GitHub
4. `git remote add origin <url>`
5. `git push -u origin main`

*Do not push/deploy without explicit authorization.*
