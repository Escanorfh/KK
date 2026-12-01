import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  getDatabaseConfig,
  getPool,
  runMigrations,
  getMigrationStatus,
  closePool,
  MIGRATION_ADVISORY_LOCK_KEY,
} from "@disbursement/database";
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

  it("throws when DATABASE_POOL_MAX exceeds the serverless cap", () => {
    expect(() =>
      getDatabaseConfig({
        DATABASE_URL: "postgresql://localhost/test",
        DATABASE_POOL_MAX: "21",
      } as NodeJS.ProcessEnv),
    ).toThrow(/DATABASE_POOL_MAX must be between 1 and 20/);
  });

  it("configures bounded connection, idle, lifetime, and statement timeouts", () => {
    const config = getDatabaseConfig({
      DATABASE_URL: "postgresql://localhost/test",
    } as NodeJS.ProcessEnv);
    expect(config.connectionTimeoutMillis).toBeGreaterThan(0);
    expect(config.connectionTimeoutMillis).toBeLessThanOrEqual(10_000);
    expect(config.idleTimeoutMillis).toBeGreaterThan(0);
    expect(config.idleTimeoutMillis).toBeLessThanOrEqual(60_000);
    expect(config.maxLifetimeSeconds).toBeGreaterThan(0);
    expect(config.maxLifetimeSeconds).toBeLessThanOrEqual(3_600);
    expect(config.options).toContain("statement_timeout=5000");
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

  it("serializes concurrent runs and releases the advisory lock", async () => {
    const dir = resolveMigrationsDir();
    const [first, second] = await Promise.all([runMigrations(dir), runMigrations(dir)]);
    expect(first.applied.length).toBe(0);
    expect(second.applied.length).toBe(0);
    expect(first.skipped.length).toBeGreaterThan(0);
    expect(second.skipped.length).toBeGreaterThan(0);

    const client = await getPool().connect();
    try {
      const lock = await client.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_lock($1, $2) AS acquired",
        [...MIGRATION_ADVISORY_LOCK_KEY],
      );
      expect(lock.rows[0]?.acquired).toBe(true);
    } finally {
      await client
        .query("SELECT pg_advisory_unlock($1, $2)", [...MIGRATION_ADVISORY_LOCK_KEY])
        .catch(() => undefined);
      client.release();
    }
  });
});