import { withTransaction, query } from "@disbursement/database";
import type { PoolClient } from "@disbursement/database";
import { createPermitSchema } from "@disbursement/validation";
import { writeAuditLogWithClient } from "./audit.repository";

export interface SyncOpInput {
  operationId: string;
  idempotencyKey: string;
  deviceId: string;
  userId: string;
  entityType: "disbursement_permit";
  entityId: string;
  operationType: "create" | "update" | "delete";
  baseVersion?: number | null;
  payload: any;
}

export interface SyncOpResult {
  operationId: string;
  idempotencyKey: string;
  status: "succeeded" | "conflict" | "failed";
  code?: string;
  message?: string;
  entityId?: string;
  serverVersion?: number | null;
  serverPermit?: any;
}

interface IdemRow {
  id: string;
  status: "succeeded" | "conflict" | "failed";
  result: any;
}

async function getIdem(client: PoolClient, userId: string, deviceId: string, idempotencyKey: string): Promise<IdemRow | null> {
  const res = await client.query<IdemRow>(
    `SELECT id, status, result FROM sync_idempotency_records WHERE user_id=$1 AND device_id=$2 AND idempotency_key=$3 FOR UPDATE`,
    [userId, deviceId, idempotencyKey],
  );
  return res.rows[0] ?? null;
}

async function putIdem(client: PoolClient, op: SyncOpInput, status: IdemRow["status"], result: any) {
  await client.query(
    `INSERT INTO sync_idempotency_records (user_id, device_id, idempotency_key, operation_id, entity_type, entity_id, operation_type, status, result)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
     ON CONFLICT (user_id, device_id, idempotency_key) DO UPDATE SET status=EXCLUDED.status, result=EXCLUDED.result, updated_at=NOW()`,
    [op.userId, op.deviceId, op.idempotencyKey, op.operationId, op.entityType, op.entityId, op.operationType, status, JSON.stringify(result)],
  );
}

async function getPermitDetail(client: PoolClient, permitId: string) {
  const res = await client.query<any>(
    `SELECT p.id, p.permit_number, p.permit_date::text AS permit_date, p.project_id, p.sector_id,
            p.requesting_entity_id, p.notes, p.created_by_user_id, p.updated_by_user_id,
            p.created_by_device_id, p.updated_by_device_id, p.version, p.deleted_at, p.deleted_by_user_id,
            p.created_at, p.updated_at, p.sync_seq,
            pr.name AS project_name, s.name AS sector_name, re.name AS requesting_entity_name, u.display_name AS creator_display_name,
            (SELECT COUNT(*)::int FROM disbursement_items di WHERE di.permit_id=p.id) AS item_count
     FROM disbursement_permits p
     JOIN projects pr ON pr.id=p.project_id
     LEFT JOIN sectors s ON s.id=p.sector_id
     JOIN requesting_entities re ON re.id=p.requesting_entity_id
     JOIN users u ON u.id=p.created_by_user_id
     WHERE p.id=$1`,
    [permitId],
  );
  const row = res.rows[0];
  if (!row) return null;
  const items = await client.query<any>(
    `SELECT id, permit_id, line_number, item_name, quantity::float AS quantity, unit_id, unit_text, notes, created_at, updated_at
     FROM disbursement_items WHERE permit_id=$1 ORDER BY line_number ASC`,
    [permitId],
  );
  return { ...row, items: items.rows };
}

async function insertItems(client: PoolClient, permitId: string, items: any[]) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    await client.query(
      `INSERT INTO disbursement_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8)`,
      [it.id ?? null, permitId, i + 1, it.itemName, it.quantity ?? null, it.unitId ?? null, it.unitText ?? null, it.notes ?? null],
    );
  }
}

async function applyCreate(client: PoolClient, op: SyncOpInput): Promise<SyncOpResult> {
  const parsed = createPermitSchema.safeParse(op.payload);
  if (!parsed.success) {
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "failed", code: "VALIDATION_ERROR", message: "بيانات العملية غير صالحة" };
    await putIdem(client, op, "failed", result);
    return result;
  }
  const p = parsed.data;
  // If permit already exists, treat as idempotent success if same entity; else conflict.
  const existing = await client.query<any>(`SELECT id, version FROM disbursement_permits WHERE id=$1`, [op.entityId]);
  if (existing.rows[0]) {
    const detail = await getPermitDetail(client, op.entityId);
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "succeeded", entityId: op.entityId, serverVersion: detail?.version ?? existing.rows[0].version, serverPermit: detail };
    await putIdem(client, op, "succeeded", result);
    return result;
  }

  await client.query(
    `INSERT INTO disbursement_permits
      (id, permit_number, permit_date, project_id, sector_id, requesting_entity_id, notes,
       created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id, version)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$9,1)`,
    [op.entityId, p.permitNumber, p.permitDate, p.projectId, p.sectorId ?? null, p.requestingEntityId, p.notes ?? null, op.userId, op.deviceId],
  );
  await insertItems(client, op.entityId, p.items ?? []);
  const detail = await getPermitDetail(client, op.entityId);
  await writeAuditLogWithClient(client, {
    userId: op.userId, deviceId: op.deviceId, action: "permit.created", entityType: "disbursement_permit", entityId: op.entityId,
    metadata: { after: detail, sync: { operationId: op.operationId, idempotencyKey: op.idempotencyKey } },
  });
  const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "succeeded", entityId: op.entityId, serverVersion: detail?.version ?? 1, serverPermit: detail };
  await putIdem(client, op, "succeeded", result);
  return result;
}

async function applyUpdate(client: PoolClient, op: SyncOpInput): Promise<SyncOpResult> {
  const parsed = createPermitSchema.safeParse(op.payload);
  if (!parsed.success) {
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "failed", code: "VALIDATION_ERROR", message: "بيانات العملية غير صالحة" };
    await putIdem(client, op, "failed", result);
    return result;
  }
  const p = parsed.data;
  const currentRes = await client.query<any>(`SELECT * FROM disbursement_permits WHERE id=$1 FOR UPDATE`, [op.entityId]);
  const current = currentRes.rows[0];
  if (!current || current.deleted_at) {
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "failed", code: "NOT_FOUND", message: "السجل غير موجود على الخادم" };
    await putIdem(client, op, "failed", result);
    return result;
  }
  const baseVersion = op.baseVersion ?? (typeof (op.payload as any)?.baseVersion === "number" ? (op.payload as any).baseVersion : undefined);
  if (typeof baseVersion !== "number" || current.version !== baseVersion) {
    const detail = await getPermitDetail(client, op.entityId);
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "conflict", code: "VERSION_CONFLICT", message: "تعارض إصدار", serverVersion: current.version, serverPermit: detail };
    await putIdem(client, op, "conflict", result);
    return result;
  }
  const before = await getPermitDetail(client, op.entityId);
  await client.query(
    `UPDATE disbursement_permits SET permit_number=$2, permit_date=$3, project_id=$4, sector_id=$5, requesting_entity_id=$6, notes=$7,
       updated_by_user_id=$8, updated_by_device_id=$9, version=version+1, updated_at=NOW()
     WHERE id=$1 AND version=$10`,
    [op.entityId, p.permitNumber, p.permitDate, p.projectId, p.sectorId ?? null, p.requestingEntityId, p.notes ?? null, op.userId, op.deviceId, baseVersion],
  );
  await client.query(`DELETE FROM disbursement_items WHERE permit_id=$1`, [op.entityId]);
  await insertItems(client, op.entityId, p.items ?? []);
  const detail = await getPermitDetail(client, op.entityId);
  await writeAuditLogWithClient(client, {
    userId: op.userId, deviceId: op.deviceId, action: "permit.updated", entityType: "disbursement_permit", entityId: op.entityId,
    metadata: { before, after: detail, sync: { operationId: op.operationId, idempotencyKey: op.idempotencyKey } },
  });
  const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "succeeded", entityId: op.entityId, serverVersion: detail?.version, serverPermit: detail };
  await putIdem(client, op, "succeeded", result);
  return result;
}

async function applyDelete(client: PoolClient, op: SyncOpInput): Promise<SyncOpResult> {
  const p = op.payload ?? {};
  const currentRes = await client.query<any>(`SELECT * FROM disbursement_permits WHERE id=$1 FOR UPDATE`, [op.entityId]);
  const current = currentRes.rows[0];
  if (!current) {
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "succeeded", entityId: op.entityId, serverVersion: null };
    await putIdem(client, op, "succeeded", result);
    return result;
  }
  if (current.deleted_at) {
    const detail = await getPermitDetail(client, op.entityId);
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "succeeded", entityId: op.entityId, serverVersion: current.version, serverPermit: detail };
    await putIdem(client, op, "succeeded", result);
    return result;
  }
  const baseVersion = op.baseVersion ?? (typeof (op.payload as any)?.baseVersion === "number" ? (op.payload as any).baseVersion : undefined);
  if (typeof baseVersion !== "number" || current.version !== baseVersion) {
    const detail = await getPermitDetail(client, op.entityId);
    const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "conflict", code: "VERSION_CONFLICT", message: "تعارض إصدار", serverVersion: current.version, serverPermit: detail };
    await putIdem(client, op, "conflict", result);
    return result;
  }
  const before = await getPermitDetail(client, op.entityId);
  await client.query(
    `UPDATE disbursement_permits SET deleted_at=NOW(), deleted_by_user_id=$2, updated_by_user_id=$2, updated_by_device_id=$3, updated_at=NOW(), version=version+1 WHERE id=$1`,
    [op.entityId, op.userId, op.deviceId],
  );
  const detail = await getPermitDetail(client, op.entityId);
  await writeAuditLogWithClient(client, {
    userId: op.userId, deviceId: op.deviceId, action: "permit.deleted", entityType: "disbursement_permit", entityId: op.entityId,
    metadata: { before, after: { deletedAt: detail?.deleted_at, version: detail?.version }, sync: { operationId: op.operationId, idempotencyKey: op.idempotencyKey } },
  });
  const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "succeeded", entityId: op.entityId, serverVersion: detail?.version, serverPermit: detail };
  await putIdem(client, op, "succeeded", result);
  return result;
}

function isPermanentPgError(err: any): boolean {
  const code = err?.code;
  return code === "23503" || code === "22P02" || code === "23502" || code === "23505" || code === "22001";
}

export async function applySyncOperation(op: SyncOpInput): Promise<SyncOpResult> {
  return withTransaction(async (client) => {
    const existing = await getIdem(client, op.userId, op.deviceId, op.idempotencyKey);
    if (existing) {
      return { operationId: op.operationId, idempotencyKey: op.idempotencyKey, ...existing.result, status: existing.status } as SyncOpResult;
    }

    await client.query("SAVEPOINT sync_op");
    try {
      let result: SyncOpResult;
      if (op.entityType !== "disbursement_permit") {
        result = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "failed", code: "UNSUPPORTED_ENTITY", message: "نوع الكيان غير مدعوم" };
        await putIdem(client, op, "failed", result);
      } else if (op.operationType === "create") {
        result = await applyCreate(client, op);
      } else if (op.operationType === "update") {
        result = await applyUpdate(client, op);
      } else if (op.operationType === "delete") {
        result = await applyDelete(client, op);
      } else {
        result = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "failed", code: "UNSUPPORTED_OP", message: "عملية غير مدعومة" };
        await putIdem(client, op, "failed", result);
      }
      await client.query("RELEASE SAVEPOINT sync_op");
      return result;
    } catch (err: any) {
      await client.query("ROLLBACK TO SAVEPOINT sync_op");
      if (isPermanentPgError(err)) {
        const result: SyncOpResult = { operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: "failed", code: "INVALID_REFERENCE", message: "بيانات العملية غير صالحة أو مرجع مفقود" };
        await putIdem(client, op, "failed", result);
        await client.query("RELEASE SAVEPOINT sync_op");
        return result;
      }
      throw err;
    }
  });
}

export async function listChangesSince(cursor: number, limit: number) {
  const lim = Math.min(Math.max(limit, 1), 200);

  // Unified change feed ordered by global sync_seq for reliable cursor advancement.
  const feed = await query<{ entity_type: string; entity_id: string; sync_seq: string }>(
    `SELECT entity_type, entity_id, sync_seq::text AS sync_seq FROM (
       SELECT 'project'::text AS entity_type, id::text AS entity_id, sync_seq FROM projects WHERE sync_seq > $1
       UNION ALL
       SELECT 'sector'::text, id::text, sync_seq FROM sectors WHERE sync_seq > $1
       UNION ALL
       SELECT 'requesting_entity'::text, id::text, sync_seq FROM requesting_entities WHERE sync_seq > $1
       UNION ALL
       SELECT 'unit'::text, id::text, sync_seq FROM units WHERE sync_seq > $1
       UNION ALL
       SELECT 'disbursement_permit'::text, id::text, sync_seq FROM disbursement_permits WHERE sync_seq > $1
     ) changes
     ORDER BY sync_seq ASC
     LIMIT $2`,
    [cursor, lim],
  );

  const rows = feed.rows;
  const hasMore = rows.length === lim;
  const lastRow = rows[rows.length - 1];
  const nextCursor = lastRow ? Number(lastRow.sync_seq) : cursor;

  const refIds: Record<string, string[]> = { project: [], sector: [], requesting_entity: [], unit: [] };
  const permitIds: string[] = [];
  for (const r of rows) {
    if (r.entity_type === "disbursement_permit") permitIds.push(r.entity_id);
    else {
      const arr = refIds[r.entity_type];
      if (arr) arr.push(r.entity_id);
    }
  }

  const referenceData: Record<string, any[]> = { projects: [], sectors: [], requesting_entities: [], units: [] };
  const refMap: Array<[string, string, string]> = [
    ["project", "projects", "projects"],
    ["sector", "sectors", "sectors"],
    ["requesting_entity", "requesting_entities", "requesting_entities"],
    ["unit", "units", "units"],
  ];
  for (const [key, table, outKey] of refMap) {
    const ids = refIds[key] ?? [];
    if (ids.length === 0) continue;
    const res = await query<any>(
      `SELECT id, name, is_active, deleted_at, created_at, updated_at, sync_seq::text AS sync_seq
       FROM ${table} WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    referenceData[outKey] = res.rows.map((r: any) => ({ ...r, sync_seq: Number(r.sync_seq) }));
  }

  let permits: any[] = [];
  let items: any[] = [];
  if (permitIds.length) {
    const pres = await query<any>(
      `SELECT p.id, p.permit_number, p.permit_date::text AS permit_date, p.project_id, p.sector_id,
              p.requesting_entity_id, p.notes, p.created_by_user_id, p.updated_by_user_id,
              p.created_by_device_id, p.updated_by_device_id, p.version, p.deleted_at, p.deleted_by_user_id,
              p.created_at, p.updated_at, p.sync_seq::text AS sync_seq
       FROM disbursement_permits p WHERE p.id = ANY($1::uuid[])`,
      [permitIds],
    );
    permits = pres.rows.map((r: any) => ({ ...r, sync_seq: Number(r.sync_seq) }));
    const ires = await query<any>(
      `SELECT id, permit_id, line_number, item_name, quantity::float AS quantity, unit_id, unit_text, notes, created_at, updated_at
       FROM disbursement_items WHERE permit_id = ANY($1::uuid[]) ORDER BY permit_id, line_number ASC`,
      [permitIds],
    );
    items = ires.rows;
  }

  return { cursor, nextCursor, hasMore, permits, items, referenceData };
}