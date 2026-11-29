import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { createUser } from "../src/repositories/user.repository";
import { createSession } from "../src/repositories/session.repository";
import { hashPassword, verifyPassword } from "../src/services/password";
import { generateSessionToken, hashSessionToken } from "../src/services/session-token";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";

const TEST_USER = {
  username: "testuser",
  password: "StrongPass123!",
  displayName: "Test User",
};

async function seedUser() {
  const passwordHash = await hashPassword(TEST_USER.password);
  return createUser({
    username: TEST_USER.username,
    passwordHash,
    displayName: TEST_USER.displayName,
  });
}

describe("password service", () => {
  it("hashes and verifies passwords", async () => {
    const hash = await hashPassword("MySecret123!");
    expect(hash).not.toBe("MySecret123!");
    expect(await verifyPassword("MySecret123!", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });
});

describe("auth endpoints", () => {
  beforeAll(async () => {
    await migrateTestDb();
  });

  beforeEach(async () => {
    await resetDb();
    await seedUser();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("logs in successfully and sets session cookie", async () => {
    const res = await api().post("/api/auth/login").send({
      username: TEST_USER.username,
      password: TEST_USER.password,
    });
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe(TEST_USER.username);
    expect(res.body.user.password_hash).toBeUndefined();
    expect(res.body.session.expiresAt).toBeTruthy();
    const cookies = res.headers["set-cookie"];
    expect(cookies).toBeDefined();
    expect(cookies.some((c: string) => c.includes("ds_session="))).toBe(true);
  });

  it("rejects invalid credentials with generic message", async () => {
    const res = await api().post("/api/auth/login").send({
      username: TEST_USER.username,
      password: "wrong-password",
    });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(res.body.error.message).toBe("اسم المستخدم أو كلمة المرور غير صحيحة");

    const res2 = await api().post("/api/auth/login").send({
      username: "nonexistent",
      password: "whatever",
    });
    expect(res2.status).toBe(401);
    expect(res2.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(res2.body.error.message).toBe("اسم المستخدم أو كلمة المرور غير صحيحة");
  });

  it("returns current user for valid session", async () => {
    const login = await api().post("/api/auth/login").send({
      username: TEST_USER.username,
      password: TEST_USER.password,
    });
    const cookie = login.headers["set-cookie"];
    const res = await api().get("/api/auth/me").set("Cookie", cookie);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe(TEST_USER.username);
  });

  it("rejects protected route without session", async () => {
    const res = await api().get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("rejects expired sessions", async () => {
    const user = await seedUser().catch(async () => {
      // user already seeded in beforeEach; fetch by login
      const login = await api().post("/api/auth/login").send({ username: TEST_USER.username, password: TEST_USER.password });
      return login.body.user;
    });
    // create an expired session directly
    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    // get user id
    const loginRes = await api().post("/api/auth/login").send({ username: TEST_USER.username, password: TEST_USER.password });
    // We need user id - easier to query DB directly
    const { query } = await import("@disbursement/database");
    const userRow = await query<{ id: string }>("SELECT id FROM users WHERE username = $1", [TEST_USER.username]);
    const userId = userRow.rows[0]!.id;
    await createSession({ userId, tokenHash, expiresAt: new Date(Date.now() - 60_000) });

    const res = await api().get("/api/auth/me").set("Cookie", [`ds_session=${token}`]);
    expect(res.status).toBe(401);
  });

  it("logs out and revokes session", async () => {
    const login = await api().post("/api/auth/login").send({
      username: TEST_USER.username,
      password: TEST_USER.password,
    });
    const cookie = login.headers["set-cookie"];
    const logout = await api().post("/api/auth/logout").set("Cookie", cookie);
    expect(logout.status).toBe(200);
    expect(logout.body.ok).toBe(true);

    const me = await api().get("/api/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);
  });
});