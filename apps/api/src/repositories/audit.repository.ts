import { query, type PoolClient } from "@disbursement/database";

export interface AuditLogInput {
  userId?: string | null;
  deviceId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRow {
  id: string;
  user_id: string | null;
  device_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  user_display_name?: string | null;
}

async function insertAuditLog(client: PoolClient | null, input: AuditLogInput): Promise<void> {
  const sql = `INSERT INTO audit_logs (user_id, device_id, action, entity_type, entity_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`;
  const params = [
    input.userId ?? null,
    input.deviceId ?? null,
    input.action,
    input.entityType,
    input.entityId ?? null,
    JSON.stringify(input.metadata ?? {}),
  ];
  if (client) {
    await client.query(sql, params);
  } else {
    await query(sql, params);
  }
}

export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  await insertAuditLog(null, input);
}

export async function writeAuditLogWithClient(client: PoolClient, input: AuditLogInput): Promise<void> {
  await insertAuditLog(client, input);
}

export async function listAuditLogs(filters: {
  userId: string;
  entityType?: string;
  entityId?: string;
  action?: string;
  limit?: number;
  offset?: number;
}): Promise<{ rows: AuditLogRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [filters.userId];
  where.push(`a.user_id = $1`);
  if (filters.entityType) {
    params.push(filters.entityType);
    where.push(`a.entity_type = $${params.length}`);
  }
  if (filters.entityId) {
    params.push(filters.entityId);
    where.push(`a.entity_id = $${params.length}`);
  }
  if (filters.action) {
    params.push(filters.action);
    where.push(`a.action = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM audit_logs a ${whereSql}`,
    params,
  );
  const total = Number(countRes.rows[0]?.count ?? 0);

  const dataParams = [...params, limit, offset];
  const dataRes = await query<AuditLogRow>(
    `SELECT a.id, a.user_id, a.device_id, a.action, a.entity_type, a.entity_id, a.metadata, a.created_at,
            u.display_name AS user_display_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id
     ${whereSql}
     ORDER BY a.created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    dataParams,
  );

  return { rows: dataRes.rows, total };
}