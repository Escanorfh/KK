import { query } from "@disbursement/database";
import { hashPassword } from "./password";
import { findUserByUsername, createUser, type PublicUser } from "../repositories/user.repository";
import { writeAuditLog } from "../repositories/audit.repository";

export interface BootstrapResult {
  created: boolean;
  user?: PublicUser;
  reason?: string;
}

export async function bootstrapAdmin(env: NodeJS.ProcessEnv = process.env): Promise<BootstrapResult> {
  const username = env.ADMIN_BOOTSTRAP_USERNAME?.trim();
  const password = env.ADMIN_BOOTSTRAP_PASSWORD;
  const displayName = env.ADMIN_BOOTSTRAP_DISPLAY_NAME?.trim() || "Administrator";

  if (!username || !password) {
    throw new Error("ADMIN_BOOTSTRAP_USERNAME and ADMIN_BOOTSTRAP_PASSWORD must be set");
  }

  const existing = await findUserByUsername(username);
  if (existing) {
    return { created: false, reason: "user_exists" };
  }

  const passwordHash = await hashPassword(password);
  // Bootstrap credentials are temporary by design. The account can only be used
  // after the owner sets a new password through /api/auth/change-password.
  const user = await createUser({
    username,
    passwordHash,
    displayName,
    status: "active",
    passwordChangeRequired: true,
  });

  // The historical migration seed depended on an existing admin user, which does not
  // exist on a fresh database when migrations run. Ensure the intended default
  // requesting entity exists after bootstrap without changing its name or template.
  await query(
    `INSERT INTO requesting_entities (name, is_active, is_default, created_by_user_id, updated_by_user_id)
     SELECT 'ورشة الموقع', TRUE, TRUE, $1, $1
     WHERE NOT EXISTS (
       SELECT 1 FROM requesting_entities WHERE name = 'ورشة الموقع' AND deleted_at IS NULL
     )`,
    [user.id],
  );

  await writeAuditLog({
    userId: user.id,
    action: "auth.bootstrap_admin_created",
    entityType: "user",
    entityId: user.id,
    metadata: { username: user.username },
  }).catch(() => undefined);

  return { created: true, user };
}