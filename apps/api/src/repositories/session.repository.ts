import { query } from "@disbursement/database";

export interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export async function createSession(input: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<SessionRow> {
  const result = await query<SessionRow>(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)
     RETURNING id, user_id, token_hash, expires_at, revoked_at, created_at`,
    [input.userId, input.tokenHash, input.expiresAt.toISOString()],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Failed to create session");
  return row;
}

export async function findActiveSessionByTokenHash(tokenHash: string): Promise<SessionRow | null> {
  const result = await query<SessionRow>(
    `SELECT id, user_id, token_hash, expires_at, revoked_at, created_at
     FROM sessions
     WHERE token_hash = $1
       AND revoked_at IS NULL
       AND expires_at > NOW()
     LIMIT 1`,
    [tokenHash],
  );
  return result.rows[0] ?? null;
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  await query(
    `UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`,
    [sessionId],
  );
}

export async function revokeSessionByTokenHash(tokenHash: string): Promise<void> {
  await query(
    `UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [tokenHash],
  );
}

/** Revoke every other active session for a user, keeping the current one alive. */
export async function revokeOtherSessions(userId: string, currentTokenHash: string): Promise<number> {
  const result = await query<{ id: string }>(
    `UPDATE sessions
     SET revoked_at = NOW()
     WHERE user_id = $1 AND token_hash <> $2 AND revoked_at IS NULL
     RETURNING id`,
    [userId, currentTokenHash],
  );
  return result.rowCount ?? 0;
}