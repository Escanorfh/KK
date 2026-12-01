import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { query } from "@disbursement/database";
import { bootstrapAdmin } from "../src/services/bootstrap";
import {
  createUser,
  findUserById,
  findUserByUsername,
} from "../src/repositories/user.repository";
import { createSession } from "../src/repositories/session.repository";
import { generateSessionToken, hashSessionToken } from "../src/services/session-token";
import { hashPassword, verifyPassword } from "../src/services/password";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";

const USERNAME = "farouk_bootstrap_test";
const TEMPORARY_PASSWORD = "TemporaryPass123!";
const NEW_PASSWORD = "ReplacementPass456!";

function bootstrapEnv(password: string): NodeJS.ProcessEnv {
  return {
    ADMIN_BOOTSTRAP_USERNAME: USERNAME,
    ADMIN_BOOTSTRAP_PASSWORD: password,
    ADMIN_BOOTSTRAP_DISPLAY_NAME: "FAROUK Test Admin",
  } as NodeJS.ProcessEnv;
}

async function login(password: string) {
  return api().post("/api/auth/login").send({ username: USERNAME, password });
}

describe("secure administrator bootstrap and forced password change", () => {
  beforeAll(async () => {
    await migrateTestDb();
  });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("creates a flagged admin with a hashed temporary password and never repeats the password", async () => {
    const result = await bootstrapAdmin(bootstrapEnv(TEMPORARY_PASSWORD));
    expect(result.created).toBe(true);
    expect(result.user?.password_change_required).toBe(true);
    expect(result.user).not.toHaveProperty("password_hash");

    const stored = await findUserByUsername(USERNAME);
    expect(stored?.password_change_required).toBe(true);
    expect(stored?.password_hash).not.toBe(TEMPORARY_PASSWORD);
    expect(await verifyPassword(TEMPORARY_PASSWORD, stored!.password_hash)).toBe(true);
  });

  it("does not reset the password or flag when bootstrap is repeated", async () => {
    await bootstrapAdmin(bootstrapEnv(TEMPORARY_PASSWORD));
    const before = await findUserByUsername(USERNAME);

    const second = await bootstrapAdmin(bootstrapEnv(NEW_PASSWORD));
    expect(second.created).toBe(false);
    expect(second.reason).toBe("user_exists");

    const after = await findUserByUsername(USERNAME);
    expect(after?.password_hash).toBe(before?.password_hash);
    expect(after?.password_change_required).toBe(true);
    expect(await verifyPassword(NEW_PASSWORD, after!.password_hash)).toBe(false);
  });

  it("limits a flagged account to the password-change flow", async () => {
    await bootstrapAdmin(bootstrapEnv(TEMPORARY_PASSWORD));
    const loginRes = await login(TEMPORARY_PASSWORD);
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.password_change_required).toBe(true);

    const cookie = loginRes.headers["set-cookie"];
    const me = await api().get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);

    const users = await api().get("/api/users").set("Cookie", cookie);
    expect(users.status).toBe(403);
    expect(users.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");

    const permits = await api().get("/api/permits").set("Cookie", cookie);
    expect(permits.status).toBe(403);
    expect(permits.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
  });

  it("rejects incorrect, weak, mismatched and reused passwords", async () => {
    await bootstrapAdmin(bootstrapEnv(TEMPORARY_PASSWORD));
    const cookie = (await login(TEMPORARY_PASSWORD)).headers["set-cookie"];

    const wrong = await api().post("/api/auth/change-password").set("Cookie", cookie).send({
      currentPassword: "not-the-current-password",
      newPassword: NEW_PASSWORD,
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe("INVALID_CURRENT_PASSWORD");

    const weak = await api().post("/api/auth/change-password").set("Cookie", cookie).send({
      currentPassword: TEMPORARY_PASSWORD,
      newPassword: "short",
    });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe("VALIDATION_ERROR");

    const mismatch = await api().post("/api/auth/change-password").set("Cookie", cookie).send({
      currentPassword: TEMPORARY_PASSWORD,
      newPassword: NEW_PASSWORD,
      confirmPassword: "DifferentPass789!",
    });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe("VALIDATION_ERROR");

    const reused = await api().post("/api/auth/change-password").set("Cookie", cookie).send({
      currentPassword: TEMPORARY_PASSWORD,
      newPassword: TEMPORARY_PASSWORD,
    });
    expect(reused.status).toBe(400);
    expect(reused.body.error.code).toBe("SAME_PASSWORD");

    const stillFlagged = await findUserByUsername(USERNAME);
    expect(stillFlagged?.password_change_required).toBe(true);
  });

  it("clears the flag, keeps the current session and revokes other sessions", async () => {
    await bootstrapAdmin(bootstrapEnv(TEMPORARY_PASSWORD));
    const loginRes = await login(TEMPORARY_PASSWORD);
    const cookie = loginRes.headers["set-cookie"];
    const user = await findUserByUsername(USERNAME);
    const userId = user!.id;

    const otherToken = generateSessionToken();
    await createSession({ userId, tokenHash: hashSessionToken(otherToken), expiresAt: new Date(Date.now() + 3_600_000) });

    const changed = await api().post("/api/auth/change-password").set("Cookie", cookie).send({
      currentPassword: TEMPORARY_PASSWORD,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(200);
    expect(changed.body.user.password_change_required).toBe(false);
    expect(changed.body.user).not.toHaveProperty("password_hash");

    const updated = await findUserById(userId);
    expect(updated?.password_change_required).toBe(false);
    expect(await verifyPassword(NEW_PASSWORD, updated!.password_hash)).toBe(true);
    expect(await verifyPassword(TEMPORARY_PASSWORD, updated!.password_hash)).toBe(false);

    const currentMe = await api().get("/api/auth/me").set("Cookie", cookie);
    expect(currentMe.status).toBe(200);

    const otherMe = await api().get("/api/auth/me").set("Authorization", `Bearer ${otherToken}`);
    expect(otherMe.status).toBe(401);

    const users = await api().get("/api/users").set("Cookie", cookie);
    expect(users.status).toBe(200);

    expect((await login(TEMPORARY_PASSWORD)).status).toBe(401);
    expect((await login(NEW_PASSWORD)).status).toBe(200);

    const audit = await query<{ action: string; metadata: { forced?: boolean } }>(
      `SELECT action, metadata FROM audit_logs WHERE action = 'auth.password_changed'`,
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].metadata.forced).toBe(true);
  });

  it("leaves ordinary users unaffected", async () => {
    const passwordHash = await hashPassword(TEMPORARY_PASSWORD);
    const user = await createUser({
      username: "ordinary_user",
      passwordHash,
      displayName: "Ordinary User",
    });
    expect(user.password_change_required).toBe(false);

    const loginRes = await api().post("/api/auth/login").send({
      username: "ordinary_user",
      password: TEMPORARY_PASSWORD,
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.password_change_required).toBe(false);

    const cookie = loginRes.headers["set-cookie"];
    expect((await api().get("/api/users").set("Cookie", cookie)).status).toBe(200);
  });
});
