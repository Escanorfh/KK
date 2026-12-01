import crypto from "node:crypto";
import type { SqliteDb } from "./index";
import { setSyncMeta } from "./index";

function asNum(v: any): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function applyPulledReferenceData(db: SqliteDb, referenceData: Record<string, any[]>) {
  const upsert = (table: string, row: any) => {
    if (!row || typeof row !== "object") return;
    const id = typeof row.id === "string" ? row.id : null;
    const name = typeof row.name === "string" ? row.name : null;
    if (!id || !name) return;
    const syncSeq = asNum(row.sync_seq) ?? 0;
    try {
      db.prepare(
        `INSERT INTO ${table} (id, name, is_active, deleted_at, sync_seq, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           is_active=excluded.is_active,
           deleted_at=excluded.deleted_at,
           sync_seq=excluded.sync_seq,
           updated_at=datetime('now')
         WHERE excluded.sync_seq > ${table}.sync_seq`,
      ).run(id, name, row.is_active ? 1 : 0, row.deleted_at ?? null, syncSeq);
    } catch {
      // Skip malformed row; do not abort whole pull.
    }
  };

  const tx = db.transaction(() => {
    for (const r of referenceData.projects ?? []) upsert("cached_projects", r);
    for (const r of referenceData.sectors ?? []) upsert("cached_sectors", r);
    for (const r of referenceData.requesting_entities ?? []) upsert("cached_requesting_entities", r);
    for (const r of referenceData.units ?? []) upsert("cached_units", r);
  });
  tx();
}

export function applyPulledPermits(db: SqliteDb, permits: any[], items: any[], currentUserId: string) {
  const itemsByPermit = new Map<string, any[]>();
  for (const it of items ?? []) {
    const arr = itemsByPermit.get(it.permit_id) ?? [];
    arr.push(it);
    itemsByPermit.set(it.permit_id, arr);
  }

  const tx = db.transaction(() => {
    for (const p of permits ?? []) {
      try {
      if (!p || typeof p !== "object" || typeof p.id !== "string") continue;
      const local = db.prepare("SELECT * FROM local_permits WHERE id = ?").get(p.id) as any | undefined;
      const serverVersion = asNum(p.version);
      const pItems = (itemsByPermit.get(p.id) ?? []).slice().sort((a, b) => (a.line_number ?? 0) - (b.line_number ?? 0));

      if (!local) {
        // New server record - cache locally as synced (only if belongs to user or we want visibility; keep user-scoped)
        // Only store permits created by/visible to current user in this simple model
        if (p.created_by_user_id !== currentUserId) continue;
        db.prepare(
          `INSERT INTO local_permits
            (id, permit_number, permit_date, project_id, sector_id, requesting_entity_id, notes,
             created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id,
             base_server_version, server_version, local_version, deleted_at, deleted_by_user_id,
             sync_state, last_sync_error, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'synced', NULL, ?, ?)`,
        ).run(
          p.id, p.permit_number, p.permit_date, p.project_id, p.sector_id ?? null, p.requesting_entity_id, p.notes ?? null,
          p.created_by_user_id, p.updated_by_user_id, p.created_by_device_id ?? null, p.updated_by_device_id ?? null,
          serverVersion, serverVersion, p.deleted_at ?? null, p.deleted_by_user_id ?? null,
          p.created_at ?? new Date().toISOString(), p.updated_at ?? new Date().toISOString(),
        );
        db.prepare("DELETE FROM local_permit_items WHERE permit_id = ?").run(p.id);
        const ins = db.prepare(
          `INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
        );
        for (const it of pItems) ins.run(it.id, p.id, it.line_number, it.item_name, it.quantity ?? null, it.unit_id ?? null, it.unit_text ?? null, it.notes ?? null);
        continue;
      }

      // Existing local record
      const hasPendingOutbox = db.prepare(
        `SELECT 1 FROM outbox_operations WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status IN ('pending','processing','failed','conflict') LIMIT 1`,
      ).get(p.id, currentUserId);

      if (!hasPendingOutbox && local.sync_state === "synced") {
        // Safe to apply server snapshot
        db.prepare(
          `UPDATE local_permits SET
            permit_number=?, permit_date=?, project_id=?, sector_id=?, requesting_entity_id=?, notes=?,
            updated_by_user_id=?, updated_by_device_id=?, base_server_version=?, server_version=?,
            deleted_at=?, deleted_by_user_id=?, sync_state='synced', last_sync_error=NULL, updated_at=?
           WHERE id=?`,
        ).run(
          p.permit_number, p.permit_date, p.project_id, p.sector_id ?? null, p.requesting_entity_id, p.notes ?? null,
          p.updated_by_user_id, p.updated_by_device_id ?? null, serverVersion, serverVersion,
          p.deleted_at ?? null, p.deleted_by_user_id ?? null, p.updated_at ?? new Date().toISOString(), p.id,
        );
        db.prepare("DELETE FROM local_permit_items WHERE permit_id = ?").run(p.id);
        const ins = db.prepare(
          `INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
        );
        for (const it of pItems) ins.run(it.id, p.id, it.line_number, it.item_name, it.quantity ?? null, it.unit_id ?? null, it.unit_text ?? null, it.notes ?? null);
        continue;
      }

      // Local has pending/conflict work. If server advanced beyond our base, record conflict info.
      const base = asNum(local.base_server_version);
      const serverAdvanced = serverVersion !== null && base !== null && serverVersion !== base;
      const serverDifferentFromKnown = serverVersion !== null && asNum(local.server_version) !== serverVersion;
      if (serverAdvanced || serverDifferentFromKnown) {
        // Upsert conflict record for visibility; do not overwrite local pending data
        const existingConflict = db.prepare(
          `SELECT id FROM local_conflicts WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status='open' LIMIT 1`,
        ).get(p.id, currentUserId) as any | undefined;
        const serverPayload = JSON.stringify({ ...p, items: pItems });
        if (existingConflict) {
          db.prepare(`UPDATE local_conflicts SET server_payload_json=?, server_version=?, reason=? WHERE id=?`)
            .run(serverPayload, serverVersion, "تم تحديث السجل على الخادم أثناء وجود تغييرات محلية معلقة", existingConflict.id);
        } else {
          // attach to latest pending outbox op if any
          const op = db.prepare(
            `SELECT id, payload_json, base_server_version FROM outbox_operations WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status IN ('pending','processing','failed','conflict') ORDER BY local_seq DESC LIMIT 1`,
          ).get(p.id, currentUserId) as any | undefined;
          db.prepare(
            `INSERT INTO local_conflicts (id, outbox_operation_id, entity_type, entity_id, user_id, local_payload_json, server_payload_json, base_server_version, server_version, reason, status, created_at)
             VALUES (?, ?, 'disbursement_permit', ?, ?, ?, ?, ?, ?, ?, 'open', datetime('now'))`,
          ).run(
            crypto.randomUUID(), op?.id ?? "pull-detected", p.id, currentUserId,
            op?.payload_json ?? JSON.stringify({ local: true }), serverPayload,
            base, serverVersion, "تم اكتشاف اختلاف بين التغييرات المحلية والإصدار الخادم",
          );
        }
        db.prepare(`UPDATE local_permits SET sync_state='conflict', server_version=?, last_sync_error=? WHERE id=?`)
          .run(serverVersion, "تعارض مزامنة: يوجد إصدار أحدث على الخادم", p.id);
        if (hasPendingOutbox) {
          db.prepare(`UPDATE outbox_operations SET status='conflict', last_error=? WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status IN ('pending','processing','failed')`)
            .run("تعارض إصدار مع الخادم", p.id, currentUserId);
        }
      }
      // If server not advanced, keep local pending as-is.
      } catch {
        // Skip malformed permit row; do not abort whole pull.
      }
    }
  });
  tx();
}

export function recordPushConflict(db: SqliteDb, args: {
  opId: string;
  entityId: string;
  userId: string;
  localPayload: unknown;
  serverPermit: unknown;
  baseServerVersion: number | null;
  serverVersion: number | null;
  reason: string;
}) {
  const tx = db.transaction(() => {
    db.prepare(`UPDATE outbox_operations SET status='conflict', last_error=?, server_result_json=? WHERE id=?`)
      .run(args.reason, JSON.stringify(args.serverPermit ?? null), args.opId);
    db.prepare(`UPDATE local_permits SET sync_state='conflict', server_version=COALESCE(?, server_version), last_sync_error=? WHERE id=?`)
      .run(args.serverVersion, args.reason, args.entityId);
    const existing = db.prepare(
      `SELECT id FROM local_conflicts WHERE outbox_operation_id=? AND status='open' LIMIT 1`,
    ).get(args.opId) as any | undefined;
    if (existing) {
      db.prepare(`UPDATE local_conflicts SET server_payload_json=?, server_version=?, reason=? WHERE id=?`)
        .run(JSON.stringify(args.serverPermit ?? null), args.serverVersion, args.reason, existing.id);
    } else {
      db.prepare(
        `INSERT INTO local_conflicts (id, outbox_operation_id, entity_type, entity_id, user_id, local_payload_json, server_payload_json, base_server_version, server_version, reason, status, created_at)
         VALUES (?, ?, 'disbursement_permit', ?, ?, ?, ?, ?, ?, ?, 'open', datetime('now'))`,
      ).run(
        crypto.randomUUID(), args.opId, args.entityId, args.userId,
        JSON.stringify(args.localPayload ?? null), JSON.stringify(args.serverPermit ?? null),
        args.baseServerVersion, args.serverVersion, args.reason,
      );
    }
  });
  tx();
}

export function markPushSynced(db: SqliteDb, args: {
  opId: string;
  entityId: string;
  userId: string;
  operationType: "create" | "update" | "delete";
  serverPermit: any;
}) {
  const tx = db.transaction(() => {
    db.prepare(`UPDATE outbox_operations SET status='synced', synced_at=datetime('now'), last_error=NULL, server_result_json=? WHERE id=?`)
      .run(JSON.stringify(args.serverPermit ?? null), args.opId);
    const serverVersion = asNum(args.serverPermit?.version);
    if (args.operationType === "delete") {
      db.prepare(`UPDATE local_permits SET sync_state='synced', server_version=COALESCE(?, server_version), base_server_version=COALESCE(?, base_server_version), last_sync_error=NULL WHERE id=?`)
        .run(serverVersion, serverVersion, args.entityId);
      return;
    }
    const p = args.serverPermit;
    if (!p) {
      db.prepare(`UPDATE local_permits SET sync_state='synced', last_sync_error=NULL WHERE id=?`).run(args.entityId);
      return;
    }
    const items = Array.isArray(p.items) ? p.items : [];
    db.prepare(
      `UPDATE local_permits SET
        permit_number=?, permit_date=?, project_id=?, sector_id=?, requesting_entity_id=?, notes=?,
        updated_by_user_id=?, updated_by_device_id=?, base_server_version=?, server_version=?,
        deleted_at=?, deleted_by_user_id=?, sync_state='synced', last_sync_error=NULL, updated_at=?
       WHERE id=?`,
    ).run(
      p.permit_number, p.permit_date, p.project_id, p.sector_id ?? null, p.requesting_entity_id, p.notes ?? null,
      p.updated_by_user_id, p.updated_by_device_id ?? null, serverVersion, serverVersion,
      p.deleted_at ?? null, p.deleted_by_user_id ?? null, p.updated_at ?? new Date().toISOString(), args.entityId,
    );
    db.prepare("DELETE FROM local_permit_items WHERE permit_id = ?").run(args.entityId);
    const ins = db.prepare(
      `INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
    );
    for (const it of items) ins.run(it.id, args.entityId, it.line_number, it.item_name, it.quantity ?? null, it.unit_id ?? null, it.unit_text ?? null, it.notes ?? null);
  });
  tx();
}

export function listConflicts(db: SqliteDb, userId: string) {
  return db.prepare(
    `SELECT c.*, p.permit_number, p.sync_state
     FROM local_conflicts c
     LEFT JOIN local_permits p ON p.id = c.entity_id
     WHERE c.user_id = ? AND c.status = 'open'
     ORDER BY c.created_at DESC`,
  ).all(userId) as any[];
}

export function resolveConflictKeepServer(db: SqliteDb, args: { conflictId: string; userId: string }) {
  const tx = db.transaction(() => {
    const conflict = db.prepare(`SELECT * FROM local_conflicts WHERE id=? AND user_id=? AND status='open'`).get(args.conflictId, args.userId) as any;
    if (!conflict) throw new Error("NOT_FOUND");
    const server = conflict.server_payload_json ? JSON.parse(conflict.server_payload_json) : null;
    if (server) {
      const serverVersion = asNum(server.version ?? conflict.server_version);
      const items = Array.isArray(server.items) ? server.items : [];
      db.prepare(
        `UPDATE local_permits SET
          permit_number=?, permit_date=?, project_id=?, sector_id=?, requesting_entity_id=?, notes=?,
          updated_by_user_id=?, updated_by_device_id=?, base_server_version=?, server_version=?,
          deleted_at=?, deleted_by_user_id=?, sync_state='synced', last_sync_error=NULL, updated_at=datetime('now')
         WHERE id=?`,
      ).run(
        server.permit_number, server.permit_date, server.project_id, server.sector_id ?? null, server.requesting_entity_id, server.notes ?? null,
        server.updated_by_user_id ?? conflict.user_id, server.updated_by_device_id ?? null, serverVersion, serverVersion,
        server.deleted_at ?? null, server.deleted_by_user_id ?? null, conflict.entity_id,
      );
      db.prepare("DELETE FROM local_permit_items WHERE permit_id = ?").run(conflict.entity_id);
      const ins = db.prepare(
        `INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
      );
      for (const it of items) ins.run(it.id ?? crypto.randomUUID(), conflict.entity_id, it.line_number, it.item_name, it.quantity ?? null, it.unit_id ?? null, it.unit_text ?? null, it.notes ?? null);
    } else {
      db.prepare(`UPDATE local_permits SET sync_state='synced', last_sync_error=NULL WHERE id=?`).run(conflict.entity_id);
    }
    // Mark related outbox ops as conflict-resolved (keep as conflict status? better mark failed with note or synced? no, "Do not remove pending operations until server confirms..." - but this was rejected in favor of server. Mark as conflict but resolved via conflict record; keep outbox op for audit, set status conflict.)
    db.prepare(`UPDATE outbox_operations SET status='conflict', last_error='تم الحل باعتماد نسخة الخادم' WHERE id=?`).run(conflict.outbox_operation_id);
    db.prepare(`UPDATE outbox_operations SET status='conflict', last_error='تم الحل باعتماد نسخة الخادم' WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status IN ('pending','failed','processing','conflict')`).run(conflict.entity_id, args.userId);
    db.prepare(`UPDATE local_conflicts SET status='resolved_keep_server', resolved_at=datetime('now') WHERE id=?`).run(args.conflictId);
  });
  tx();
  return { ok: true };
}

export function resolveConflictApplyLocal(db: SqliteDb, args: { conflictId: string; userId: string; deviceUuid: string; deviceDbId?: string | null }) {
  const tx = db.transaction(() => {
    const conflict = db.prepare(`SELECT * FROM local_conflicts WHERE id=? AND user_id=? AND status='open'`).get(args.conflictId, args.userId) as any;
    if (!conflict) throw new Error("NOT_FOUND");
    const localPayload = conflict.local_payload_json ? JSON.parse(conflict.local_payload_json) : null;
    const server = conflict.server_payload_json ? JSON.parse(conflict.server_payload_json) : null;
    const serverVersion = asNum(server?.version ?? conflict.server_version);
    if (serverVersion === null) throw new Error("MISSING_SERVER_VERSION");

    // Update local permit to reflect local payload as pending update based on current server version
    if (localPayload) {
      db.prepare(
        `UPDATE local_permits SET
          permit_number=?, permit_date=?, project_id=?, sector_id=?, requesting_entity_id=?, notes=?,
          updated_by_user_id=?, updated_by_device_id=?, base_server_version=?, sync_state='pending_update', last_sync_error=NULL, updated_at=datetime('now')
         WHERE id=?`,
      ).run(
        localPayload.permitNumber, localPayload.permitDate, localPayload.projectId, localPayload.sectorId ?? null,
        localPayload.requestingEntityId, localPayload.notes ?? null, args.userId, args.deviceDbId ?? null, serverVersion, conflict.entity_id,
      );
      db.prepare("DELETE FROM local_permit_items WHERE permit_id=?").run(conflict.entity_id);
      const ins = db.prepare(`INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,datetime('now'),datetime('now'))`);
      const items = Array.isArray(localPayload.items) ? localPayload.items : [];
      items.forEach((it: any, i: number) => ins.run(it.id ?? crypto.randomUUID(), conflict.entity_id, i + 1, it.itemName, it.quantity ?? null, it.unitId ?? null, it.unitText ?? null, it.notes ?? null));
    }

    // Supersede old conflicted outbox ops for this entity
    db.prepare(`UPDATE outbox_operations SET status='conflict', last_error='تم استبداله بعملية حل تعارض' WHERE entity_type='disbursement_permit' AND entity_id=? AND user_id=? AND status IN ('pending','failed','processing','conflict')`).run(conflict.entity_id, args.userId);

    // Enqueue a fresh update op based on current server version
    const opId = crypto.randomUUID();
    const idem = crypto.randomUUID();
    const seq = (db.prepare("SELECT COALESCE(MAX(local_seq),0)+1 AS seq FROM outbox_operations").get() as any).seq;
    const payload = localPayload ?? {};
    db.prepare(
      `INSERT INTO outbox_operations (id, idempotency_key, device_uuid, user_id, entity_type, entity_id, operation_type, payload_json, base_server_version, local_seq, status, created_at)
       VALUES (?, ?, ?, ?, 'disbursement_permit', ?, 'update', ?, ?, ?, 'pending', datetime('now'))`,
    ).run(opId, idem, args.deviceUuid, args.userId, conflict.entity_id, JSON.stringify(payload), serverVersion, seq);

    db.prepare(`UPDATE local_conflicts SET status='resolved_apply_local', resolved_at=datetime('now') WHERE id=?`).run(args.conflictId);
  });
  tx();
  return { ok: true };
}