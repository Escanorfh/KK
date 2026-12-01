import "dotenv/config";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { closePool, getDatabaseConfig, getPool, type PoolClient } from "@disbursement/database";

type Status = "PASS" | "WARN" | "FAIL";

interface CheckResult {
  status: Status;
  name: string;
  detail: string;
}

const checks: CheckResult[] = [];

function record(status: Status, name: string, detail: string): void {
  checks.push({ status, name, detail });
}

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** Redact credentials before any error text reaches stdout/stderr. */
function sanitize(message: string, connectionString?: string): string {
  let result = message;
  if (connectionString) {
    try {
      const url = new URL(connectionString);
      for (const raw of [url.username, url.password, url.password && decodeURIComponent(url.password)]) {
        if (raw) result = result.split(raw).join("***");
      }
    } catch {
      // An invalid URL is already reported by the URL shape check.
    }
  }
  return result.replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, "postgres://***@");
}

interface Endpoint {
  protocol: string;
  host: string;
  port: string;
  database: string;
}

function parseEndpoint(connectionString: string): Endpoint | null {
  try {
    const url = new URL(connectionString);
    return {
      protocol: url.protocol,
      host: url.hostname,
      port: url.port || "5432",
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
    };
  } catch {
    return null;
  }
}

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

const REQUIRED_TABLES = [
  "users",
  "devices",
  "sessions",
  "audit_logs",
  "projects",
  "sectors",
  "units",
  "requesting_entities",
  "disbursement_permits",
  "disbursement_items",
  "sync_idempotency_records",
  "sync_device_checkpoints",
  "import_operations",
  "schema_migrations",
] as const;

const REQUIRED_PRIVILEGES = ["SELECT", "INSERT", "UPDATE", "DELETE"] as const;

async function verify(config: ReturnType<typeof getDatabaseConfig>): Promise<void> {
  // ----- Local configuration checks (no network I/O, no secrets printed) -----
  const endpoint = parseEndpoint(config.connectionString);
  if (!endpoint) {
    record("FAIL", "DATABASE_URL shape", "not a parseable URL; credentials omitted");
  } else {
    const validProtocol = endpoint.protocol === "postgres:" || endpoint.protocol === "postgresql:";
    const validShape = validProtocol && endpoint.host.length > 0 && endpoint.database.length > 0;
    record(
      validShape ? "PASS" : "FAIL",
      "DATABASE_URL shape",
      `protocol=${endpoint.protocol}; host=${endpoint.host}; port=${endpoint.port}; database=${endpoint.database}; credentials omitted`,
    );
  }

  const sslEnabled = config.ssl !== false;
  const rejectUnauthorized = config.ssl === false ? "n/a" : config.ssl.rejectUnauthorized;
  record(
    sslEnabled ? "PASS" : "WARN",
    "TLS configuration",
    sslEnabled
      ? `DATABASE_SSL=true; rejectUnauthorized=${rejectUnauthorized}`
      : "DATABASE_SSL=false (acceptable locally; enable TLS for the production Wasmer endpoint)",
  );

  record(
    config.max >= 1 && config.max <= 20 ? "PASS" : "FAIL",
    "Pool settings",
    `max=${config.max}; connectionTimeoutMillis=${config.connectionTimeoutMillis}; idleTimeoutMillis=${config.idleTimeoutMillis}; maxLifetimeSeconds=${config.maxLifetimeSeconds}; ${config.options}`,
  );

  if (!endpoint || (endpoint.protocol !== "postgres:" && endpoint.protocol !== "postgresql:")) {
    record("FAIL", "Database checks", "skipped: DATABASE_URL is not a valid PostgreSQL URL");
    return;
  }

  // ----- Read-only database checks -----
  const client: PoolClient = await getPool().connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN READ ONLY");
    transactionOpen = true;

    const server = await client.query<{
      version: string;
      current_database: string;
      current_user: string;
      server_addr: string | null;
      server_port: string | null;
      ssl: boolean | null;
    }>(`
      SELECT
        version() AS version,
        current_database()::text AS current_database,
        current_user::text AS current_user,
        inet_server_addr()::text AS server_addr,
        inet_server_port()::text AS server_port,
        (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS ssl
    `);
    const info = server.rows[0];
    if (info) {
      record("PASS", "Server identity", `${info.version.split(",")[0]}; database=${info.current_database}; user=${info.current_user}; endpoint=${info.server_addr ?? "local"}:${info.server_port ?? "?"}`);
      record(
        info.ssl === true ? "PASS" : "WARN",
        "Negotiated TLS",
        info.ssl === true
          ? "current backend is using TLS"
          : "current backend is not using TLS (expected when DATABASE_SSL=false or for local sockets)",
      );
    } else {
      record("FAIL", "Server identity", "no row returned from server introspection");
    }

    const migrationsDir = resolveMigrationsDir();
    const expectedMigrations = (await fsp.readdir(migrationsDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
      .map((entry) => entry.name)
      .sort();

    const tracking = await client.query<{ regclass: string | null }>(
      "SELECT to_regclass('public.schema_migrations')::text AS regclass",
    );
    if (!tracking.rows[0]?.regclass) {
      record("FAIL", "Migration tracking", "public.schema_migrations does not exist; migrations have not been applied");
    } else {
      const appliedRows = await client.query<{ filename: string }>(
        "SELECT filename FROM public.schema_migrations ORDER BY filename ASC",
      );
      const applied = new Set(appliedRows.rows.map((row) => row.filename));
      const pending = expectedMigrations.filter((name) => !applied.has(name));
      const unexpected = [...applied].filter((name) => !expectedMigrations.includes(name));
      record(
        pending.length === 0 && unexpected.length === 0 ? "PASS" : "FAIL",
        "Migration state",
        `expected=${expectedMigrations.join(",")}; applied=${[...applied].sort().join(",")}; pending=${pending.join(",") || "none"}; unexpected=${unexpected.join(",") || "none"}`,
      );
    }

    const tableRows = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
    );
    const present = new Set(tableRows.rows.map((row) => row.table_name));
    const missingTables = REQUIRED_TABLES.filter((table) => !present.has(table));
    record(
      missingTables.length === 0 ? "PASS" : "FAIL",
      "Required tables",
      missingTables.length === 0
        ? `all ${REQUIRED_TABLES.length} expected tables present`
        : `missing: ${missingTables.join(",")}`,
    );

    const privilegeGaps: string[] = [];
    for (const table of REQUIRED_TABLES) {
      if (!present.has(table)) continue;
      const result = await client.query<{
        sel: boolean;
        ins: boolean;
        upd: boolean;
        del: boolean;
      }>(
        `SELECT
           has_table_privilege(current_user, $1, 'SELECT') AS sel,
           has_table_privilege(current_user, $1, 'INSERT') AS ins,
           has_table_privilege(current_user, $1, 'UPDATE') AS upd,
           has_table_privilege(current_user, $1, 'DELETE') AS del`,
        [`public.${table}`],
      );
      const row = result.rows[0];
      if (!row) continue;
      const grants: Record<(typeof REQUIRED_PRIVILEGES)[number], boolean> = {
        SELECT: row.sel,
        INSERT: row.ins,
        UPDATE: row.upd,
        DELETE: row.del,
      };
      for (const privilege of REQUIRED_PRIVILEGES) {
        if (!grants[privilege]) privilegeGaps.push(`${table}:${privilege}`);
      }
    }
    record(
      privilegeGaps.length === 0 ? "PASS" : "WARN",
      "Table privileges",
      privilegeGaps.length === 0
        ? `current user has SELECT/INSERT/UPDATE/DELETE on all present tables`
        : `missing: ${privilegeGaps.join(",")}`,
    );

    // Counts are last: a statement timeout here cannot invalidate earlier checks.
    try {
      const counts: string[] = [];
      for (const table of REQUIRED_TABLES) {
        if (!present.has(table)) continue;
        const result = await client.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM public.${quoteIdentifier(table)}`,
        );
        counts.push(`${table}=${result.rows[0]?.n ?? "?"}`);
      }
      record("PASS", "Row counts (read-only)", counts.join(", "));
    } catch (error) {
      record("WARN", "Row counts (read-only)", `skipped: ${sanitize((error as Error).message, config.connectionString)}`);
    }
  } finally {
    if (transactionOpen) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Failed to roll back read-only transaction", sanitize((rollbackError as Error).message, config.connectionString));
      }
    }
    client.release();
  }
}

async function main(): Promise<void> {
  const config = getDatabaseConfig();
  try {
    await verify(config);
  } finally {
    await closePool();
  }

  for (const check of checks) {
    console.log(`[${check.status}] ${check.name}: ${check.detail}`);
  }
  const failed = checks.filter((check) => check.status === "FAIL").length;
  const warned = checks.filter((check) => check.status === "WARN").length;
  console.log(`SUMMARY: ${checks.length} checks, ${failed} failed, ${warned} warnings. No writes performed.`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  let config: ReturnType<typeof getDatabaseConfig> | undefined;
  try {
    config = getDatabaseConfig();
  } catch {
    // DATABASE_URL may be the very thing that is missing.
  }
  console.error("Wasmer verification failed", sanitize((err as Error).message, config?.connectionString));
  await closePool().catch(() => undefined);
  process.exit(1);
});
