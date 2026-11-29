import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { createUser } from "../src/repositories/user.repository";
import { hashPassword } from "../src/services/password";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";

async function seedAndLogin(username = "user1", password = "StrongPass123!") {
  const passwordHash = await hashPassword(password);
  await createUser({ username, passwordHash, displayName: username });
  const login = await api().post("/api/auth/login").send({ username, password });
  return { cookie: login.headers["set-cookie"], loginBody: login.body };
}

describe("device registration", () => {
  beforeAll(async () => {
    await migrateTestDb();
  });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("registers device for authenticated user", async () => {
    const { cookie } = await seedAndLogin();
    const res = await api()
      .post("/api/devices/register")
      .set("Cookie", cookie)
      .send({
        deviceUuid: "11111111-1111-4111-8111-111111111111",
        deviceName: "Office PC",
        platform: "windows",
        appVersion: "0.1.0",
      });

    expect(res.status).toBe(200);
    expect(res.body.device.deviceUuid).toBe("11111111-1111-4111-8111-111111111111");
    expect(res.body.device.deviceName).toBe("Office PC");
  });

  it("rejects unauthenticated device registration", async () => {
    const res = await api().post("/api/devices/register").send({
      deviceUuid: "11111111-1111-4111-8111-111111111111",
      deviceName: "Office PC",
      platform: "windows",
      appVersion: "0.1.0",
    });
    expect(res.status).toBe(401);
  });

  it("rejects device uuid registered to another user", async () => {
    const user1 = await seedAndLogin("user1");
    await api()
      .post("/api/devices/register")
      .set("Cookie", user1.cookie)
      .send({
        deviceUuid: "22222222-2222-4222-8222-222222222222",
        deviceName: "PC1",
        platform: "windows",
        appVersion: "0.1.0",
      });

    const user2 = await seedAndLogin("user2");
    const res = await api()
      .post("/api/devices/register")
      .set("Cookie", user2.cookie)
      .send({
        deviceUuid: "22222222-2222-4222-8222-222222222222",
        deviceName: "PC2",
        platform: "windows",
        appVersion: "0.1.0",
      });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("DEVICE_CONFLICT");
  });
});