import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getDatabaseConfig, runMigrations, getMigrationStatus, closePool } from "@disbursement/database";
import { resolveMigrationsDir, migrateTestDb, disconnectDb } from "./helpers/db";

describe("database config", () => {
  it("throws when DATABASE_URL is missing", () => {
    expect(() => getDatabaseConfig({} as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
  });

  it("throws when DATABASE_POOL_MAX is invalid", () => {
    expect(() =>
      getDatabaseConfig({ DATABASE_URL: "postgresql://localhost/test", DATABASE_POOL_MAX: "0" } as NodeJS.ProcessEnv),
    ).toThrow(/DATABASE_POOL_MAX/);
  });

  it("parses valid config", () => {
    const config = getDatabaseConfig({
      DATABASE_URL: "postgresql://localhost/test",
      DATABASE_SSL: "true",
      DATABASE_POOL_MAX: "3",
      DATABASE_SSL_REJECT_UNAUTHORIZED: "false",
    } as NodeJS.ProcessEnv);
    expect(config.max).toBe(3);
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
  });
});

describe("migrations", () => {
  beforeAll(async () => {
    await migrateTestDb();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("applies migrations and is idempotent", async () => {
    const dir = resolveMigrationsDir();
    const first = await runMigrations(dir);
    const second = await runMigrations(dir);
    expect(first.applied.length + first.skipped.length).toBeGreaterThan(0);
    expect(second.applied.length).toBe(0);
    expect(second.skipped.length).toBeGreaterThan(0);
  });

  it("reports migration status", async () => {
    const status = await getMigrationStatus(resolveMigrationsDir());
    expect(status.pending.length).toBe(0);
    expect(status.applied).toContain("001_init_auth.sql");
  });
});