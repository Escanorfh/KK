import "dotenv/config";
import path from "node:path";
import fs from "node:fs";
import { closePool, runMigrations } from "@disbursement/database";

function resolveMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "database/migrations"),
    path.resolve(process.cwd(), "../../database/migrations"),
    path.resolve(process.cwd(), "../../../database/migrations"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Migrations directory not found. Tried: ${candidates.join(", ")}`);
}

async function main() {
  const migrationsDir = resolveMigrationsDir();
  const result = await runMigrations(migrationsDir);
  console.log(`Migrations applied: ${result.applied.length}`);
  for (const name of result.applied) console.log(`  + ${name}`);
  console.log(`Migrations skipped: ${result.skipped.length}`);
  await closePool();
}

main().catch(async (err) => {
  console.error("Migration failed", err);
  await closePool().catch(() => undefined);
  process.exit(1);
});