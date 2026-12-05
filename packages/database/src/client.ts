import { Pool, type PoolClient, type QueryResultRow } from "pg";

export type { PoolClient };

let pool: Pool | undefined;

const DEFAULT_POOL_MAX = 5;
const MAX_POOL_MAX = 20;
const CONNECTION_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 30_000;
const MAX_LIFETIME_SECONDS = 1_800;
const STATEMENT_TIMEOUT_MS = 5_000;

export interface DatabaseConfig {
  connectionString: string;
  max: number;
  ssl: false | { rejectUnauthorized: boolean; ca?: string };
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
  maxLifetimeSeconds: number;
  options: string;
}

function safeHostFromConnectionString(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    return url.hostname;
  } catch {
    return "<unparseable>";
  }
}

export function getDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured");
  }

  // Safe diagnostic: reveals which env var is in use and the resolved hostname only.
  // Never logs credentials or the full connection string.
  const safeHost = safeHostFromConnectionString(connectionString);
  console.info(
    `[db-config] DATABASE_URL in use | hostname=${safeHost} | ssl=${env.DATABASE_SSL === "true"}`,
  );

  const max = Number(env.DATABASE_POOL_MAX ?? DEFAULT_POOL_MAX);
  if (!Number.isInteger(max) || max <= 0 || max > MAX_POOL_MAX) {
    throw new Error(`DATABASE_POOL_MAX must be between 1 and ${MAX_POOL_MAX}`);
  }

  const sslEnabled = env.DATABASE_SSL === "true";
  const rejectUnauthorized = env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false";
  const ca = env.DATABASE_CA_CERT;

  return {
    connectionString,
    max,
    ssl: sslEnabled ? { rejectUnauthorized, ca } : false,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
    maxLifetimeSeconds: MAX_LIFETIME_SECONDS,
    options: `-c statement_timeout=${STATEMENT_TIMEOUT_MS}`,
  };
}

export function getPool(): Pool {
  if (pool) return pool;
  const config = getDatabaseConfig();
  pool = new Pool(config);

  pool.on("error", (err) => {
    console.error("Unexpected PostgreSQL pool error", err);
  });

  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = undefined;
  }
}

export async function checkDatabaseConnection(): Promise<{ ok: true; now: string }> {
  const result = await getPool().query<{ now: string }>("SELECT NOW()::text AS now");
  return { ok: true, now: result.rows[0]?.now ?? new Date().toISOString() };
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  let transactionStarted = false;
  let commitAttempted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const result = await fn(client);
    commitAttempted = true;
    await client.query("COMMIT");
    return result;
  } catch (error) {
    // COMMIT failures leave the transaction state indeterminate: issuing a
    // ROLLBACK afterwards can mask the original commit error.
    if (transactionStarted && !commitAttempted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Failed to roll back transaction", rollbackError);
        if (error instanceof Error && error.cause === undefined) {
          error.cause = rollbackError;
        }
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: unknown[],
) {
  return getPool().query<T>(text, values);
}
