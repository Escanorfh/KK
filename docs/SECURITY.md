# Security Notes (Draft)

## Status
Draft - Phase 1. Security controls will be implemented in Phase 2+.

## Baseline Requirements
- Password hashing: Argon2id or bcrypt (to be selected in Phase 2; Argon2id preferred)
- No plaintext passwords; no password hashes in frontend responses
- Secure authentication sessions or appropriately secured tokens
- Protect all private API routes
- Logout implemented
- No public self-registration
- Secure initial admin provisioning via script/env bootstrap; no hardcoded credentials
- Every server-side write operation tracks authenticated user

## Application Security Controls (Planned)
- Input validation (Zod/shared schemas) on frontend and backend
- Parameterized queries / safe ORM - no SQL injection
- Authorization middleware
- Login rate limiting
- Secure HTTP headers (helmet)
- CORS restrictions
- Safe error responses (no stack traces/secrets to clients)
- Request logging without sensitive data

## Secrets Management
- `.env.example` contains placeholders only
- Never commit `.env` or real secrets
- Never place DB credentials or auth secrets in `NEXT_PUBLIC_*`
- Document exact env vars per Vercel project

## Audit
- Audit events for create/update/delete/restore/sync-critical actions
- Immutable through normal operations
- No credentials, password hashes, or session secrets in audit data

## Open Items
- Auth mechanism choice (session cookie vs token) - PROPOSED decision in Phase 2
- SQLite encryption-at-rest evaluation for desktop
- Backup/restore responsibilities
