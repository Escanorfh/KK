import fs from "node:fs/promises";
import path from "node:path";
import { getPool, withTransaction } from "./client";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

const MIGRATIONS_TABLE = "schema_migrations";

// Deterministic session-level advisory lock key ("SARF" / "MIGR").
export const MIGRATION_ADVISORY_LOCK_KEY = [0x53415246, 0x4d494752] as const;

async function ensureMigrationsTable(): Promise<void> {
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
      id SERIAL PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

async function getAppliedMigrations(): Promise<Set<string>> {
  const result = await getPool().query<{ filename: string }>(
    `SELECT filename FROM ${MIGRATIONS_TABLE} ORDER BY filename ASC`,
  );
  return new Set(result.rows.map((r) => r.filename));
}

export async function runMigrations(migrationsDir: string): Promise<MigrationResult> {
  const lockClient = await getPool().connect();
  let runError: unknown;
  try {
    await lockClient.query("SELECT pg_advisory_lock($1, $2)", [...MIGRATION_ADVISORY_LOCK_KEY]);
    try {
      return await applyMigrations(migrationsDir);
    } catch (error) {
      runError = error;
      throw error;
    } finally {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1, $2)", [...MIGRATION_ADVISORY_LOCK_KEY]);
      } catch (unlockError) {
        console.error("Failed to release migration advisory lock", unlockError);
        if (runError === undefined) throw unlockError;
      }
    }
  } finally {
    lockClient.release();
  }
}

async function applyMigrations(migrationsDir: string): Promise<MigrationResult> {
  await ensureMigrationsTable();
  const appliedSet = await getAppliedMigrations();

  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(".sql"))
    .map((e) => e.name)
    .sort();

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of files) {
    if (appliedSet.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const fullPath = path.join(migrationsDir, filename);
    const sql = await fs.readFile(fullPath, "utf8");

    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        `INSERT INTO ${MIGRATIONS_TABLE} (filename) VALUES ($1)`,
        [filename],
      );
    });

    applied.push(filename);
  }

  return { applied, skipped };
}

export async function getMigrationStatus(migrationsDir: string): Promise<{
  applied: string[];
  pending: string[];
}> {
  await ensureMigrationsTable();
  const appliedSet = await getAppliedMigrations();
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(".sql"))
    .map((e) => e.name)
    .sort();

  return {
    applied: files.filter((f) => appliedSet.has(f)),
    pending: files.filter((f) => !appliedSet.has(f)),
  };
}
