import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { bootstrapAdmin } from "../src/services/bootstrap";
import { findUserByUsername } from "../src/repositories/user.repository";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";

describe("bootstrap admin", () => {
  beforeAll(async () => {
    await migrateTestDb();
  });

  beforeEach(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("creates initial admin when missing", async () => {
    const result = await bootstrapAdmin({
      ADMIN_BOOTSTRAP_USERNAME: "admin",
      ADMIN_BOOTSTRAP_PASSWORD: "StrongPassword123!",
      ADMIN_BOOTSTRAP_DISPLAY_NAME: "Admin",
    } as NodeJS.ProcessEnv);

    expect(result.created).toBe(true);
    expect(result.user?.username).toBe("admin");
    const user = await findUserByUsername("admin");
    expect(user).not.toBeNull();
  });

  it("is idempotent and does not overwrite existing user", async () => {
    const env = {
      ADMIN_BOOTSTRAP_USERNAME: "admin",
      ADMIN_BOOTSTRAP_PASSWORD: "StrongPassword123!",
      ADMIN_BOOTSTRAP_DISPLAY_NAME: "Admin",
    } as NodeJS.ProcessEnv;

    const first = await bootstrapAdmin(env);
    const second = await bootstrapAdmin({
      ...env,
      ADMIN_BOOTSTRAP_PASSWORD: "DifferentPassword!",
      ADMIN_BOOTSTRAP_DISPLAY_NAME: "Changed",
    } as NodeJS.ProcessEnv);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.reason).toBe("user_exists");

    const user = await findUserByUsername("admin");
    expect(user?.display_name).toBe("Admin");
  });

  it("fails when credentials are missing", async () => {
    await expect(bootstrapAdmin({} as NodeJS.ProcessEnv)).rejects.toThrow(/ADMIN_BOOTSTRAP_USERNAME/);
  });
});