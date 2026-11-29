import crypto from "node:crypto";
import type { SqliteDb } from "./index";

export type OutboxStatus = "pending" | "processing" | "synced" | "conflict" | "failed";
export type OutboxOpType = "create" | "update" | "delete";

export interface OutboxOperation {
  id: string;
  idempotency_key: string;
  device_uuid: string;
  user_id: string;
  entity_type: string;
  entity_id: string;
  operation_type: OutboxOpType;
  payload_json: string;
  base_server_version: number | null;
  local_seq: number;
  created_at: string;
  retry_count: number;
  status: OutboxStatus;
  last_error: string | null;
  last_attempt_at: string | null;
  synced_at: string | null;
  server_result_json: string | null;
}

export function nextLocalSeq(db: SqliteDb): number {
  const row = db.prepare("SELECT COALESCE(MAX(local_seq), 0) + 1 AS seq FROM outbox_operations").get() as { seq: number };
  return Number(row.seq);
}

export function enqueueOutboxOperation(db: SqliteDb, op: {
  deviceUuid: string;
  userId: string;
  entityType: string;
  entityId: string;
  operationType: OutboxOpType;
  payload: unknown;
  baseServerVersion: number | null;
}): OutboxOperation {
  const id = crypto.randomUUID();
  const idempotencyKey = crypto.randomUUID();
  const localSeq = nextLocalSeq(db);
  db.prepare(
    `INSERT INTO outbox_operations
      (id, idempotency_key, device_uuid, user_id, entity_type, entity_id, operation_type, payload_json, base_server_version, local_seq, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  ).run(id, idempotencyKey, op.deviceUuid, op.userId, op.entityType, op.entityId, op.operationType, JSON.stringify(op.payload), op.baseServerVersion, localSeq);
  return db.prepare("SELECT * FROM outbox_operations WHERE id = ?").get(id) as OutboxOperation;
}

export function getPendingOutboxBatch(db: SqliteDb, userId: string, limit: number): OutboxOperation[] {
  return db.prepare(
    `SELECT * FROM outbox_operations
     WHERE user_id = ? AND status IN ('pending','failed')
     ORDER BY local_seq ASC
     LIMIT ?`,
  ).all(userId, limit) as OutboxOperation[];
}

export function markOutboxProcessing(db: SqliteDb, ids: string[]): void {
  const stmt = db.prepare("UPDATE outbox_operations SET status='processing', last_attempt_at=datetime('now') WHERE id=? AND status IN ('pending','failed')");
  const tx = db.transaction((arr: string[]) => { for (const id of arr) stmt.run(id); });
  tx(ids);
}

export function markOutboxSynced(db: SqliteDb, id: string, serverResult: unknown): void {
  db.prepare(
    `UPDATE outbox_operations SET status='synced', synced_at=datetime('now'), last_error=NULL, server_result_json=? WHERE id=?`,
  ).run(JSON.stringify(serverResult ?? null), id);
}

export function markOutboxConflict(db: SqliteDb, id: string, error: string, serverResult: unknown): void {
  db.prepare(
    `UPDATE outbox_operations SET status='conflict', last_error=?, server_result_json=? WHERE id=?`,
  ).run(error, JSON.stringify(serverResult ?? null), id);
}

export function markOutboxFailed(db: SqliteDb, id: string, error: string, incrementRetry = true): void {
  if (incrementRetry) {
    db.prepare(
      `UPDATE outbox_operations SET status='failed', last_error=?, retry_count=retry_count+1 WHERE id=?`,
    ).run(error, id);
  } else {
    db.prepare(`UPDATE outbox_operations SET status='failed', last_error=? WHERE id=?`).run(error, id);
  }
}

export function markOutboxPending(db: SqliteDb, id: string): void {
  db.prepare(`UPDATE outbox_operations SET status='pending', last_error=NULL WHERE id=?`).run(id);
}

export function getOutboxCounts(db: SqliteDb, userId: string) {
  const rows = db.prepare(
    `SELECT status, COUNT(*) as count FROM outbox_operations WHERE user_id = ? GROUP BY status`,
  ).all(userId) as Array<{ status: string; count: number }>;
  const counts = { pending: 0, processing: 0, synced: 0, conflict: 0, failed: 0 };
  for (const r of rows) {
    if (r.status in counts) (counts as any)[r.status] = Number(r.count);
  }
  return counts;
}

export function listOutboxOperations(db: SqliteDb, userId: string, limit = 100): OutboxOperation[] {
  return db.prepare(
    `SELECT * FROM outbox_operations WHERE user_id = ? ORDER BY local_seq DESC LIMIT ?`,
  ).all(userId, limit) as OutboxOperation[];
}

export function resetProcessingToPending(db: SqliteDb, userId?: string): void {
  if (userId) {
    db.prepare(`UPDATE outbox_operations SET status='pending' WHERE user_id=? AND status='processing'`).run(userId);
  } else {
    db.prepare(`UPDATE outbox_operations SET status='pending' WHERE status='processing'`).run();
  }
}