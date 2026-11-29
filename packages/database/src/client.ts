import { Pool, type PoolClient, type QueryResultRow } from "pg";

export type { PoolClient };

let pool: Pool | undefined;

export interface DatabaseConfig {
  connectionString: string;
  max: number;
  ssl: false | { rejectUnauthorized: boolean };
}

export function getDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured");
  }

  const max = Number(env.DATABASE_POOL_MAX ?? 5);
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("DATABASE_POOL_MAX must be a positive integer");
  }

  const sslEnabled = env.DATABASE_SSL === "true";
  const rejectUnauthorized = env.DATABASE_SSL_REJECT_UNAUTHORIZED !== "false";

  return {
    connectionString,
    max,
    ssl: sslEnabled ? { rejectUnauthorized } : false,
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
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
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
