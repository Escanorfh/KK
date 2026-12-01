import crypto from "node:crypto";
import type { SqliteDb } from "./index";
import { nextLocalSeq } from "./outbox";

export interface LocalPermitItemInput {
  id?: string;
  itemName: string;
  quantity?: number | null;
  unitId?: string | null;
  unitText?: string | null;
  notes?: string | null;
}

export interface LocalPermitInput {
  permitNumber: string;
  permitDate: string;
  projectId: string;
  sectorId?: string | null;
  requestingEntityId: string;
  notes?: string | null;
  items: LocalPermitItemInput[];
}

export interface LocalPermitRow {
  id: string;
  permit_number: string;
  permit_date: string;
  project_id: string;
  sector_id: string | null;
  requesting_entity_id: string;
  notes: string | null;
  created_by_user_id: string;
  updated_by_user_id: string;
  created_by_device_id: string | null;
  updated_by_device_id: string | null;
  base_server_version: number | null;
  server_version: number | null;
  local_version: number;
  deleted_at: string | null;
  deleted_by_user_id: string | null;
  sync_state: string;
  last_sync_error: string | null;
  created_at: string;
  updated_at: string;
}

function nowIso() { return new Date().toISOString(); }

function normalizeItems(items: LocalPermitItemInput[]) {
  return items.map((it, i) => ({
    id: it.id || crypto.randomUUID(),
    line_number: i + 1,
    item_name: it.itemName,
    quantity: it.quantity ?? null,
    unit_id: it.unitId ?? null,
    unit_text: it.unitText ?? null,
    notes: it.notes ?? null,
  }));
}

function permitPayload(row: LocalPermitRow, items: any[]) {
  return {
    permitNumber: row.permit_number,
    permitDate: row.permit_date,
    projectId: row.project_id,
    sectorId: row.sector_id,
    requestingEntityId: row.requesting_entity_id,
    notes: row.notes,
    items: items.map((it) => ({
      id: it.id,
      itemName: it.item_name,
      quantity: it.quantity,
      unitId: it.unit_id,
      unitText: it.unit_text,
      notes: it.notes,
    })),
  };
}

function upsertItems(db: SqliteDb, permitId: string, items: ReturnType<typeof normalizeItems>) {
  db.prepare("DELETE FROM local_permit_items WHERE permit_id = ?").run(permitId);
  const stmt = db.prepare(
    `INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
  );
  for (const it of items) {
    stmt.run(it.id, permitId, it.line_number, it.item_name, it.quantity, it.unit_id, it.unit_text, it.notes);
  }
}

function getPermitRow(db: SqliteDb, id: string): LocalPermitRow | undefined {
  return db.prepare("SELECT * FROM local_permits WHERE id = ?").get(id) as LocalPermitRow | undefined;
}

function getPermitItems(db: SqliteDb, permitId: string) {
  return db.prepare("SELECT * FROM local_permit_items WHERE permit_id = ? ORDER BY line_number ASC").all(permitId) as any[];
}

function findProcessingOp(db: SqliteDb, entityId: string, userId: string) {
  return db.prepare(
    `SELECT id, operation_type, status FROM outbox_operations
     WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status='processing'
     ORDER BY local_seq DESC LIMIT 1`,
  ).get(entityId, userId) as any | undefined;
}

function assertNoInFlightOp(db: SqliteDb, entityId: string, userId: string) {
  const inFlight = findProcessingOp(db, entityId, userId);
  if (inFlight) throw new Error("OP_IN_FLIGHT");
}

function findPendingCreateOp(db: SqliteDb, entityId: string, userId: string) {
  return db.prepare(
    `SELECT * FROM outbox_operations WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND operation_type='create' AND status IN ('pending','failed')
     ORDER BY local_seq DESC LIMIT 1`,
  ).get(entityId, userId) as any | undefined;
}

function findPendingUpdateOp(db: SqliteDb, entityId: string, userId: string) {
  return db.prepare(
    `SELECT * FROM outbox_operations WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND operation_type='update' AND status IN ('pending','failed')
     ORDER BY local_seq DESC LIMIT 1`,
  ).get(entityId, userId) as any | undefined;
}

export function createLocalPermit(db: SqliteDb, args: {
  userId: string;
  deviceUuid: string;
  deviceDbId?: string | null;
  input: LocalPermitInput;
}): { permit: any } {
  const tx = db.transaction(() => {
    const id = crypto.randomUUID();
    const now = nowIso();
    const items = normalizeItems(args.input.items);
    db.prepare(
      `INSERT INTO local_permits
        (id, permit_number, permit_date, project_id, sector_id, requesting_entity_id, notes,
         created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id,
         base_server_version, server_version, local_version, sync_state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, 'pending_create', ?, ?)`,
    ).run(
      id, args.input.permitNumber, args.input.permitDate, args.input.projectId, args.input.sectorId ?? null,
      args.input.requestingEntityId, args.input.notes ?? null, args.userId, args.userId,
      args.deviceDbId ?? null, args.deviceDbId ?? null, now, now,
    );
    upsertItems(db, id, items);
    const row = getPermitRow(db, id)!;
    const its = getPermitItems(db, id);
    const payload = permitPayload(row, its);
    const opId = crypto.randomUUID();
    const idem = crypto.randomUUID();
    const seq = nextLocalSeq(db);
    db.prepare(
      `INSERT INTO outbox_operations
        (id, idempotency_key, device_uuid, user_id, entity_type, entity_id, operation_type, payload_json, base_server_version, local_seq, status, created_at)
       VALUES (?, ?, ?, ?, 'disbursement_permit', ?, 'create', ?, NULL, ?, 'pending', datetime('now'))`,
    ).run(opId, idem, args.deviceUuid, args.userId, id, JSON.stringify(payload), seq);
    return { ...row, items: its };
  });
  const permit = tx();
  return { permit };
}

export function updateLocalPermit(db: SqliteDb, args: {
  id: string;
  userId: string;
  deviceUuid: string;
  deviceDbId?: string | null;
  input: LocalPermitInput;
  baseServerVersion?: number | null;
}): { permit: any } {
  const tx = db.transaction(() => {
    const existing = getPermitRow(db, args.id);
    if (!existing || existing.deleted_at) throw new Error("NOT_FOUND");
    // Don't allow editing if there's an open conflict - must resolve first
    if (existing.sync_state === "conflict") throw new Error("CONFLICT_OPEN");
    // Never mutate an outbox operation while the sync engine is pushing it.
    assertNoInFlightOp(db, args.id, args.userId);

    const now = nowIso();
    const items = normalizeItems(args.input.items);
    const wasPendingCreate = existing.sync_state === "pending_create";
    const nextState = wasPendingCreate ? "pending_create" : "pending_update";

    db.prepare(
      `UPDATE local_permits SET
        permit_number=?, permit_date=?, project_id=?, sector_id=?, requesting_entity_id=?, notes=?,
        updated_by_user_id=?, updated_by_device_id=?, local_version=local_version+1, sync_state=?, last_sync_error=NULL, updated_at=?
       WHERE id=?`,
    ).run(
      args.input.permitNumber, args.input.permitDate, args.input.projectId, args.input.sectorId ?? null,
      args.input.requestingEntityId, args.input.notes ?? null, args.userId, args.deviceDbId ?? null, nextState, now, args.id,
    );
    upsertItems(db, args.id, items);
    const row = getPermitRow(db, args.id)!;
    const its = getPermitItems(db, args.id);
    const payload = permitPayload(row, its);

    // Coalesce: if pending create exists, update its payload; else if pending update exists, update it; else enqueue new update.
    const pendingCreate = findPendingCreateOp(db, args.id, args.userId);
    if (pendingCreate) {
      db.prepare(`UPDATE outbox_operations SET payload_json=?, last_error=NULL, status='pending' WHERE id=?`).run(JSON.stringify(payload), pendingCreate.id);
    } else {
      const pendingUpdate = findPendingUpdateOp(db, args.id, args.userId);
      if (pendingUpdate) {
        db.prepare(`UPDATE outbox_operations SET payload_json=?, base_server_version=?, last_error=NULL, status='pending' WHERE id=?`)
          .run(JSON.stringify(payload), args.baseServerVersion ?? row.base_server_version ?? row.server_version ?? null, pendingUpdate.id);
      } else {
        const opId = crypto.randomUUID();
        const idem = crypto.randomUUID();
        const seq = nextLocalSeq(db);
        const baseVersion = args.baseServerVersion ?? row.server_version ?? row.base_server_version ?? null;
        db.prepare(
          `INSERT INTO outbox_operations
            (id, idempotency_key, device_uuid, user_id, entity_type, entity_id, operation_type, payload_json, base_server_version, local_seq, status, created_at)
           VALUES (?, ?, ?, ?, 'disbursement_permit', ?, 'update', ?, ?, ?, 'pending', datetime('now'))`,
        ).run(opId, idem, args.deviceUuid, args.userId, args.id, JSON.stringify(payload), baseVersion, seq);
      }
    }

    return { ...row, items: its };
  });
  const permit = tx();
  return { permit };
}

export function deleteLocalPermit(db: SqliteDb, args: {
  id: string;
  userId: string;
  deviceUuid: string;
  deviceDbId?: string | null;
  baseServerVersion?: number | null;
}): { ok: true } {
  const tx = db.transaction(() => {
    const existing = getPermitRow(db, args.id);
    if (!existing || existing.deleted_at) throw new Error("NOT_FOUND");
    if (existing.sync_state === "conflict") throw new Error("CONFLICT_OPEN");
    // Never mutate/remove an outbox operation while the sync engine is pushing it.
    assertNoInFlightOp(db, args.id, args.userId);

    const now = nowIso();
    const pendingCreate = findPendingCreateOp(db, args.id, args.userId);
    if (pendingCreate) {
      // Never synced to server - remove pending create, mark locally deleted as synced tombstone to keep it simple
      db.prepare(`DELETE FROM outbox_operations WHERE id=?`).run(pendingCreate.id);
      // Also remove any pending updates for same entity (processing is blocked above)
      db.prepare(`DELETE FROM outbox_operations WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status IN ('pending','failed')`).run(args.id, args.userId);
      db.prepare(`UPDATE local_permits SET deleted_at=?, deleted_by_user_id=?, updated_by_user_id=?, updated_by_device_id=?, sync_state='synced', last_sync_error=NULL, updated_at=? WHERE id=?`)
        .run(now, args.userId, args.userId, args.deviceDbId ?? null, now, args.id);
      return;
    }

    // Has been synced (or has pending update) - enqueue delete, coalescing any pending update
    db.prepare(`DELETE FROM outbox_operations WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND operation_type='update' AND status IN ('pending','failed')`).run(args.id, args.userId);
    db.prepare(`UPDATE local_permits SET deleted_at=?, deleted_by_user_id=?, updated_by_user_id=?, updated_by_device_id=?, sync_state='pending_delete', last_sync_error=NULL, updated_at=? WHERE id=?`)
      .run(now, args.userId, args.userId, args.deviceDbId ?? null, now, args.id);

    const opId = crypto.randomUUID();
    const idem = crypto.randomUUID();
    const seq = nextLocalSeq(db);
    const baseVersion = args.baseServerVersion ?? existing.server_version ?? existing.base_server_version ?? null;
    db.prepare(
      `INSERT INTO outbox_operations
        (id, idempotency_key, device_uuid, user_id, entity_type, entity_id, operation_type, payload_json, base_server_version, local_seq, status, created_at)
       VALUES (?, ?, ?, ?, 'disbursement_permit', ?, 'delete', ?, ?, ?, 'pending', datetime('now'))`,
    ).run(opId, idem, args.deviceUuid, args.userId, args.id, JSON.stringify({ baseVersion }), baseVersion, seq);
  });
  tx();
  return { ok: true };
}

export function listLocalPermits(db: SqliteDb, userId: string, filters: any = {}) {
  const where: string[] = ["p.created_by_user_id = ?"];
  const params: any[] = [userId];
  if (!filters.includeDeleted) {
    where.push("p.deleted_at IS NULL");
  }
  if (filters.permitNumber) { where.push("p.permit_number LIKE ?"); params.push(`%${filters.permitNumber}%`); }
  if (filters.projectId) { where.push("p.project_id = ?"); params.push(filters.projectId); }
  if (filters.requestingEntityId) { where.push("p.requesting_entity_id = ?"); params.push(filters.requestingEntityId); }
  if (filters.dateFrom) { where.push("p.permit_date >= ?"); params.push(filters.dateFrom); }
  if (filters.dateTo) { where.push("p.permit_date <= ?"); params.push(filters.dateTo); }
  if (filters.syncState) { where.push("p.sync_state = ?"); params.push(filters.syncState); }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const rawLimit = Number(filters.limit);
  const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 100, 1), 500);
  const rawOffset = Number(filters.offset);
  const offset = Math.max(Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0, 0);
  const rows = db.prepare(
    `SELECT p.*,
            pr.name AS project_name,
            s.name AS sector_name,
            re.name AS requesting_entity_name,
            (SELECT COUNT(*) FROM local_permit_items i WHERE i.permit_id = p.id) AS item_count
     FROM local_permits p
     LEFT JOIN cached_projects pr ON pr.id = p.project_id
     LEFT JOIN cached_sectors s ON s.id = p.sector_id
     LEFT JOIN cached_requesting_entities re ON re.id = p.requesting_entity_id
     ${whereSql}
     ORDER BY p.updated_at DESC
     LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset) as any[];

  const total = (db.prepare(
    `SELECT COUNT(*) as c FROM local_permits p ${whereSql}`,
  ).get(...params) as any).c as number;

  return { data: rows, total };
}

export function getLocalPermit(db: SqliteDb, id: string, userId: string) {
  const row = db.prepare(
    `SELECT p.*,
            pr.name AS project_name,
            s.name AS sector_name,
            re.name AS requesting_entity_name
     FROM local_permits p
     LEFT JOIN cached_projects pr ON pr.id = p.project_id
     LEFT JOIN cached_sectors s ON s.id = p.sector_id
     LEFT JOIN cached_requesting_entities re ON re.id = p.requesting_entity_id
     WHERE p.id = ? AND p.created_by_user_id = ?`,
  ).get(id, userId) as any;
  if (!row) return null;
  const items = getPermitItems(db, id);
  return { ...row, items };
}