import path from "node:path";
import fs from "node:fs";
import { closePool, getPool, runMigrations } from "@disbursement/database";

export function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "database/migrations"),
    path.resolve(process.cwd(), "../../database/migrations"),
    path.resolve(__dirname, "../../../../database/migrations"),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error("Migrations directory not found");
}

export async function migrateTestDb(): Promise<void> {
  await runMigrations(resolveMigrationsDir());
}

export async function resetDb(): Promise<void> {
  await getPool().query(`
    TRUNCATE TABLE
      sync_idempotency_records,
      sync_device_checkpoints,
      import_operations,
      disbursement_items,
      disbursement_permits,
      units,
      requesting_entities,
      sectors,
      projects,
      audit_logs,
      sessions,
      devices,
      users
    RESTART IDENTITY CASCADE;
  `);
}

export async function disconnectDb(): Promise<void> {
  await closePool();
}