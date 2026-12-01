import { query } from "@disbursement/database";

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  display_name: string;
  status: "active" | "disabled";
  created_at: string;
  updated_at: string;
}

export type PublicUser = Omit<UserRow, "password_hash">;

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  const result = await query<UserRow>(
    `SELECT id, username, password_hash, display_name, status, created_at, updated_at
     FROM users WHERE username = $1 LIMIT 1`,
    [username],
  );
  return result.rows[0] ?? null;
}

export async function findUserById(id: string): Promise<UserRow | null> {
  const result = await query<UserRow>(
    `SELECT id, username, password_hash, display_name, status, created_at, updated_at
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
}): Promise<PublicUser> {
  const result = await query<PublicUser>(
    `INSERT INTO users (username, password_hash, display_name, status)
     VALUES ($1, $2, $3, $4)
     RETURNING id, username, display_name, status, created_at, updated_at`,
    [input.username, input.passwordHash, input.displayName, input.status ?? "active"],
  );
  const row = result.rows[0];
  if (!row) throw new Error("Failed to create user");
  return row;
}

export async function listUsers(): Promise<PublicUser[]> {
  const result = await query<PublicUser>(
    `SELECT id, username, display_name, status, created_at, updated_at FROM users ORDER BY display_name ASC`,
  );
  return result.rows;
}

export function toPublicUser(user: UserRow): PublicUser {
  const { password_hash: _passwordHash, ...publicUser } = user;
  return publicUser;
}