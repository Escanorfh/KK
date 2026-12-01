# Security

Phase 6 findings, fixes and remaining risks are recorded in [PHASE6.md](PHASE6.md).

## Implemented Controls

### Authentication & Sessions
- Password hashing: **bcryptjs** (bcrypt, cost 12). Portable across Windows dev and Vercel serverless; spec allows Argon2id or bcrypt.
- No plaintext passwords stored; no password hashes in API responses.
- Login: username/password; generic failure message does not reveal username existence.
- Session token: 32-byte random token, base64url; only **SHA-256 hash** stored in DB (`sessions.token_hash`).
- Raw token delivered via HTTP-only cookie (`ds_session` by default). Bearer token also accepted for API/testing/cross-origin scenarios.
- Phase 4: login response also includes `token` for Electron desktop main process to store in OS secure storage; token is not stored in SQLite. Web clients continue using cookie-based auth.
- Cookie defaults: `httpOnly=true`, `secure` in production (configurable), `sameSite=lax` (configurable), optional domain, `path=/`.
- Session expiration via `AUTH_SESSION_TTL_HOURS`; expired/revoked sessions rejected.
- Logout revokes session (`revoked_at`) and clears cookie. Desktop clears secure token but preserves pending local outbox.
- No public registration endpoint.

### Authorization
- `attachAuthContext` resolves session/user/device from cookie or Bearer token.
- `requireAuth` middleware protects private routes; returns 401 for missing/invalid session.
- Reference data, permits, audit, and sync endpoints require authentication.
- Sync endpoints validate device ownership/active status for the authenticated user; device UUID in body/query is not trusted without ownership check.
- Device context resolved only for devices belonging to authenticated user. Client-supplied user ID is never trusted as identity.
- No fine-grained RBAC yet; authenticated users can manage reference data and permits (owner decision pending).

### Bootstrap Admin
- Script: `npm run db:bootstrap-admin -w @disbursement/api`
- Requires `ADMIN_BOOTSTRAP_USERNAME` and `ADMIN_BOOTSTRAP_PASSWORD` env vars.
- No hardcoded credentials; no default password.
- Idempotent: if username exists, skips without overwriting password or creating duplicate.
- Creates audit log `auth.bootstrap_admin_created` (no secrets).

### API Hardening
- `helmet` enabled.
- CORS configured via `CORS_ORIGIN` with `credentials: true`.
- JSON body limit 1MB.
- Login rate limiting via `express-rate-limit` (configurable window/max). **Serverless note:** in-memory limiter is per-instance; effective in dev/single instance, partially effective across multiple serverless instances.
- Generic 500 error response; no stack traces or internal details exposed.
- Request logging avoids secrets; audit metadata excludes passwords/tokens/hashes.
- Sync push is bounded (max 100 ops), idempotent, and transactionally records results.
- Cookie-authenticated mutations require a trusted same-origin/first-party origin; Bearer clients remain supported.
- Permits, audit, Excel history/export, reports, sync pull and local desktop exports are owner-scoped.

### Database Safety
- Parameterized queries via `pg` - SQL injection protection.
- Transactions for migrations, permit writes, and sync apply/idempotency recording.
- No secrets in `NEXT_PUBLIC_*`.

### Electron / Desktop Security (Phase 4)
- `contextIsolation=true`, `nodeIntegration=false`, `sandbox=true` in BrowserWindow.
- Narrow preload API only; no arbitrary SQL/file IPC. Inputs validated in main process.
- SQLite stored in Electron `userData`, not install directory; FK/WAL enabled.
- Raw auth token stored in Electron `safeStorage`-encrypted file, not in SQLite; when OS encryption is unavailable the app fails closed instead of persisting a reversible token. Cached session/user tables contain metadata only.
- Pending outbox operations are user-scoped; account switching/session expiry does not delete pending ops. In-flight `processing` operations are immutable until retry resolution.
- Navigation, window opening and renderer permissions are deny-by-default with an expected-origin allowlist.

## Open / Future
- Argon2id migration if desired (not required now).
- Shared rate-limit store for multi-instance serverless.
- Role/permission model.
- SQLite encryption-at-rest / SQLCipher evaluation if stronger local-at-rest guarantees required.
- Full Electron packaging, code signing, and native module rebuild verification on target Windows environment.