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
  const user = await createUser({ username, passwordHash, displayName, status: "active" });

  await writeAuditLog({
    userId: user.id,
    action: "auth.bootstrap_admin_created",
    entityType: "user",
    entityId: user.id,
    metadata: { username: user.username },
  }).catch(() => undefined);

  return { created: true, user };
}