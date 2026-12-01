import { query } from "@disbursement/database";

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  status: "active" | "disabled";
  password_change_required: boolean;
  created_at: string;
  updated_at: string;
}

export type PublicUser = Omit<UserRow, "password_hash">;

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  const result = await query<UserRow>(
    `SELECT id, username, password_hash, display_name, status, password_change_required, created_at, updated_at
     FROM users WHERE username = $1 LIMIT 1`,
    [username],
  );
  return result.rows[0] ?? null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const result = await query<UserRow>(
    `SELECT id, username, password_hash, display_name, status, password_change_required, created_at, updated_at
     FROM users WHERE id = $1 LIMIT 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function createUser(input: {
  username: string;
  passwordHash: string;
  displayName: string;
  status?: "active" | "disabled";
  passwordChangeRequired?: boolean;
}): Promise<PublicUser> {
  const result = await query<PublicUser>(
    `INSERT INTO users (username, password_hash, display_name, status, password_change_required)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, username, display_name, status, password_change_required, created_at, updated_at`,
    [
      input.username,
      input.passwordHash,
      input.displayName,
      input.status ?? "active",
      input.passwordChangeRequired ?? false,
    ],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Failed to create user");
  return row;
}

/** Atomically installs a new password hash and clears the temporary-password flag. */
export async function updateUserPassword(input: {
  userId: string;
  passwordHash: string;
}): Promise<PublicUser> {
  const result = await query<PublicUser>(
    `UPDATE users
     SET password_hash = $2, password_change_required = FALSE, updated_at = NOW()
     WHERE id = $1
     RETURNING id, username, display_name, status, password_change_required, created_at, updated_at`,
    [input.userId, input.passwordHash],
  );
  const row = result.rows[0];
  if (!row) throw new Error("User not found");
  return row;
}

export async function listUsers(): Promise<PublicUser[]> {
  const result = await query<PublicUser>(
    `SELECT id, username, display_name, status, password_change_required, created_at, updated_at
     FROM users ORDER BY display_name ASC`,
  );
  return result.rows;
}

export function toPublicUser(user: UserRow): PublicUser {
  const { password_hash: _passwordHash, ...publicUser } = user;
  return publicUser;
}