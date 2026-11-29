# Security (Phase 3)

## Implemented Controls

### Authentication & Sessions
- Password hashing: **bcryptjs** (bcrypt, cost 12). Chosen for portability across Windows dev and Vercel serverless; spec allows Argon2id or bcrypt.
- No plaintext passwords stored; no password hashes in API responses.
- Login: username/password; generic failure message does not reveal username existence.
- Session token: 32-byte random token, base64url; only **SHA-256 hash** stored in DB (`sessions.token_hash`).
- Raw token delivered via HTTP-only cookie (`ds_session` by default). Bearer token also accepted for API/testing/cross-origin scenarios.
- Cookie defaults: `httpOnly=true`, `secure` in production (configurable), `sameSite=lax` (configurable), optional domain, `path=/`.
- Session expiration via `AUTH_SESSION_TTL_HOURS`; expired/revoked sessions rejected.
- Logout revokes session (`revoked_at`) and clears cookie.
- No public registration endpoint.

### Authorization
- `attachAuthContext` resolves session/user/device from cookie or Bearer token.
- `requireAuth` middleware protects private routes; returns 401 for missing/invalid session.
- Reference data, permits, and audit endpoints require authentication.
- Device context resolved only for devices belonging to authenticated user (`x-device-id` header). Client-supplied user ID is never trusted as identity.
- Phase 3 has no fine-grained RBAC; authenticated users can manage reference data and permits (owner decision pending for stricter policy).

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
- Login rate limiting via `express-rate-limit` (configurable window/max). **Serverless note:** in-memory limiter is per-instance; effective in dev/single instance, partially effective across multiple serverless instances. For stronger production guarantees, move to shared store (Redis/DB) in a later phase.
- Generic 500 error response; no stack traces or internal details exposed.
- Request logging avoids secrets; audit metadata excludes passwords/tokens/hashes.

### Database Safety
- Parameterized queries via `pg` - SQL injection protection.
- Transactions for migration application and migration tracking record.
- No secrets in `NEXT_PUBLIC_*`.

## Open / Future
- Argon2id migration if desired (not required now).
- Shared rate-limit store for multi-instance serverless.
- Role/permission model (Phase 2 explicitly minimal).
- SQLite encryption-at-rest evaluation (Phase 4).