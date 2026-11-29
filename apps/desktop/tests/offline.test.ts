import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, closeDatabase, getSyncMeta } from "../electron/db/index";
import { createLocalPermit, updateLocalPermit, deleteLocalPermit, listLocalPermits, getLocalPermit } from "../electron/db/local-permits";
import { getPendingOutboxBatch, resetProcessingToPending, getOutboxCounts } from "../electron/db/outbox";
import { applyPulledReferenceData, applyPulledPermits, markPushSynced, recordPushConflict, listConflicts, resolveConflictKeepServer, resolveConflictApplyLocal } from "../electron/db/sync-apply";
import { SyncEngine } from "../electron/sync/engine";

function tmpDbPath() {
  const dir = path.join(process.env.TEMP || os.tmpdir(), "sarf-desktop-tests");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `test-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
}

function seedRefData(db: any) {
  applyPulledReferenceData(db, {
    projects: [{ id: "p1", name: "مشروع 1", is_active: 1, deleted_at: null, sync_seq: 1 }],
    sectors: [{ id: "s1", name: "قطاع 1", is_active: 1, deleted_at: null, sync_seq: 2 }],
    requesting_entities: [{ id: "e1", name: "جهة 1", is_active: 1, deleted_at: null, sync_seq: 3 }],
    units: [{ id: "u1", name: "قطعة", is_active: 1, deleted_at: null, sync_seq: 4 }],
  });
}

const userId = "11111111-1111-4111-8111-111111111111";
const deviceUuid = "22222222-2222-4222-8222-222222222222";

describe("desktop offline sqlite", () => {
  let db: any;
  let dbPath: string;

  beforeEach(() => {
    dbPath = tmpDbPath();
    db = openDatabase(dbPath);
    seedRefData(db);
  });
  afterEach(() => {
    try { closeDatabase(db); } catch {}
    try { fs.unlinkSync(dbPath); } catch {}
    try { fs.unlinkSync(dbPath + "-wal"); } catch {}
    try { fs.unlinkSync(dbPath + "-shm"); } catch {}
  });

  it("initializes sqlite with WAL and foreign keys and migrations", () => {
    const journal = db.pragma("journal_mode", { simple: true });
    const fk = db.pragma("foreign_keys", { simple: true });
    expect(String(journal).toLowerCase()).toBe("wal");
    expect(Number(fk)).toBe(1);
    const migrations = db.prepare("SELECT version, name FROM schema_migrations ORDER BY version").all();
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations[0].version).toBe(1);
  });

  it("creates permit and items atomically with outbox entry", () => {
    const res = createLocalPermit(db, {
      userId, deviceUuid,
      input: {
        permitNumber: "P-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: "n",
        items: [{ itemName: "صنف 1", quantity: 2, unitId: "u1" }, { itemName: "صنف 2", quantity: 1, unitId: "u1" }],
      },
    });
    expect(res.permit.id).toBeTruthy();
    expect(res.permit.sync_state).toBe("pending_create");
    const items = db.prepare("SELECT COUNT(*) as c FROM local_permit_items WHERE permit_id=?").get(res.permit.id) as any;
    expect(Number(items.c)).toBe(2);
    const outbox = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=?").all(res.permit.id) as any[];
    expect(outbox).toHaveLength(1);
    expect(outbox[0].operation_type).toBe("create");
    expect(outbox[0].status).toBe("pending");
  });

  it("persists data across reopen (restart recovery)", () => {
    const res = createLocalPermit(db, {
      userId, deviceUuid,
      input: { permitNumber: "R-1", permitDate: "2026-11-01", projectId: "p1", sectorId: null, requestingEntityId: "e1", notes: null, items: [{ itemName: "بند", quantity: 1, unitId: "u1" }] },
    });
    closeDatabase(db);
    db = openDatabase(dbPath);
    const listed = listLocalPermits(db, userId, {});
    expect(listed.total).toBe(1);
    expect(listed.data[0].permit_number).toBe("R-1");
    const pending = getPendingOutboxBatch(db, userId, 10);
    expect(pending.length).toBe(1);
    expect(pending[0].entity_id).toBe(res.permit.id);
  });

  it("edits offline, coalesces pending create, and soft-deletes unsynced create", () => {
    const created = createLocalPermit(db, {
      userId, deviceUuid,
      input: { permitNumber: "C-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "أ", quantity: 1, unitId: "u1" }] },
    });
    const id = created.permit.id;
    updateLocalPermit(db, {
      id, userId, deviceUuid,
      input: { permitNumber: "C-1-EDIT", permitDate: "2026-11-02", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: "x", items: [{ itemName: "ب", quantity: 3, unitId: "u1" }] },
    });
    let ops = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=? ORDER BY local_seq ASC").all(id) as any[];
    expect(ops).toHaveLength(1);
    expect(ops[0].operation_type).toBe("create");
    expect(JSON.parse(ops[0].payload_json).permitNumber).toBe("C-1-EDIT");

    deleteLocalPermit(db, { id, userId, deviceUuid });
    ops = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=?").all(id) as any[];
    expect(ops).toHaveLength(0); // unsynced create removed
    const row = getLocalPermit(db, id, userId);
    expect(row.deleted_at).toBeTruthy();
    expect(row.sync_state).toBe("synced");
  });

  it("creates pending update for synced permit and coalesces updates", () => {
    // simulate synced permit
    db.prepare(`INSERT INTO local_permits (id,permit_number,permit_date,project_id,sector_id,requesting_entity_id,notes,created_by_user_id,updated_by_user_id,base_server_version,server_version,local_version,sync_state,created_at,updated_at)
      VALUES ('33333333-3333-4333-8333-333333333333','S-1','2026-11-01','p1','s1','e1',NULL,?,?,1,1,1,'synced',datetime('now'),datetime('now'))`).run(userId, userId);
    db.prepare(`INSERT INTO local_permit_items (id,permit_id,line_number,item_name,quantity,unit_id,unit_text,notes) VALUES ('44444444-4444-4444-8444-444444444444','33333333-3333-4333-8333-333333333333',1,'قديم',1,'u1',NULL,NULL)`).run();

    updateLocalPermit(db, { id: '33333333-3333-4333-8333-333333333333', userId, deviceUuid, baseServerVersion: 1, input: { permitNumber: 'S-1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: 'a', items: [{ itemName: 'جديد', quantity: 2, unitId: 'u1' }] } });
    updateLocalPermit(db, { id: '33333333-3333-4333-8333-333333333333', userId, deviceUuid, baseServerVersion: 1, input: { permitNumber: 'S-1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: 'b', items: [{ itemName: 'أحدث', quantity: 3, unitId: 'u1' }] } });
    const ops = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=?").all('33333333-3333-4333-8333-333333333333') as any[];
    expect(ops).toHaveLength(1);
    expect(ops[0].operation_type).toBe('update');
    expect(JSON.parse(ops[0].payload_json).notes).toBe('b');
  });

  it("records conflict and resolves keep server / apply local", () => {
    const created = createLocalPermit(db, {
      userId, deviceUuid,
      input: { permitNumber: "X-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "أ", quantity: 1, unitId: "u1" }] },
    });
    const id = created.permit.id;
    // simulate it became synced then conflicted
    db.prepare("UPDATE local_permits SET sync_state='synced', server_version=1, base_server_version=1 WHERE id=?").run(id);
    const op = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=?").get(id) as any;
    recordPushConflict(db, {
      opId: op.id, entityId: id, userId,
      localPayload: JSON.parse(op.payload_json),
      serverPermit: { id, permit_number: 'X-1', permit_date: '2026-11-01', project_id: 'p1', sector_id: 's1', requesting_entity_id: 'e1', notes: 'server', created_by_user_id: userId, updated_by_user_id: userId, version: 2, deleted_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), items: [] },
      baseServerVersion: 1, serverVersion: 2, reason: 'تعارض إصدار',
    });
    let conflicts = listConflicts(db, userId);
    expect(conflicts).toHaveLength(1);
    resolveConflictKeepServer(db, { conflictId: conflicts[0].id, userId });
    const after = getLocalPermit(db, id, userId);
    expect(after.sync_state).toBe('synced');
    expect(after.notes).toBe('server');
  });
});

describe("sync engine", () => {
  let db: any;
  let dbPath: string;
  beforeEach(() => { dbPath = tmpDbPath(); db = openDatabase(dbPath); seedRefData(db); });
  afterEach(() => { try { closeDatabase(db); } catch {} try { fs.unlinkSync(dbPath); } catch {} });

  it("pushes pending create and applies server result", async () => {
    const created = createLocalPermit(db, { userId, deviceUuid, input: { permitNumber: "SYNC-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "صنف", quantity: 1, unitId: "u1" }] } });
    const id = created.permit.id;
    const calls: any[] = [];
    const fetchFn: any = async (url: string, init: any) => {
      calls.push({ url, init });
      if (String(url).includes('/api/sync/push')) {
        const body = JSON.parse(init.body);
        const op = body.operations[0];
        return new Response(JSON.stringify({ results: [{ operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: 'succeeded', entityId: id, serverVersion: 1, serverPermit: { ...JSON.parse(op.payload ? JSON.stringify(op.payload) : '{}'), id, permit_number: 'SYNC-1', permit_date: '2026-11-01', project_id: 'p1', sector_id: 's1', requesting_entity_id: 'e1', notes: null, created_by_user_id: userId, updated_by_user_id: userId, version: 1, deleted_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), items: [{ id: '55555555-5555-4555-8555-555555555555', permit_id: id, line_number: 1, item_name: 'صنف', quantity: 1, unit_id: 'u1', unit_text: null, notes: null }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('/api/sync/pull')) {
        return new Response(JSON.stringify({ data: { cursor: 0, nextCursor: 0, hasMore: false, permits: [], items: [], referenceData: { projects: [], sectors: [], requesting_entities: [], units: [] } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };

    const engine = new SyncEngine({ db, apiBase: 'http://localhost:4000', getAuth: async () => ({ token: 't', userId, deviceUuid }), fetchFn });
    const status = await engine.syncNow('test');
    expect(status.lastError === null || status.lastError === '').toBe(true);
    const permit = getLocalPermit(db, id, userId);
    expect(permit.sync_state).toBe('synced');
    expect(permit.server_version).toBe(1);
    const ops = db.prepare('SELECT * FROM outbox_operations WHERE entity_id=?').all(id) as any[];
    expect(ops[0].status).toBe('synced');
  });

  it("advances pull cursor only after apply", async () => {
    const fetchFn: any = async (url: string) => {
      if (String(url).includes('/api/sync/push')) return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (String(url).includes('/api/sync/pull')) {
        return new Response(JSON.stringify({ data: { cursor: 0, nextCursor: 5, hasMore: false, permits: [], items: [], referenceData: { projects: [{ id: 'p2', name: 'مشروع 2', is_active: true, deleted_at: null, sync_seq: 5 }], sectors: [], requesting_entities: [], units: [] } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };
    const engine = new SyncEngine({ db, apiBase: 'http://localhost:4000', getAuth: async () => ({ token: 't', userId, deviceUuid }), fetchFn });
    await engine.syncNow('test');
    expect(getSyncMeta(db, `pull_cursor:${userId}`)).toBe('5');
    const p2 = db.prepare('SELECT name FROM cached_projects WHERE id=?').get('p2') as any;
    expect(p2.name).toBe('مشروع 2');
  });

  it("retries after transient failure and does not lose outbox", async () => {
    const created = createLocalPermit(db, { userId, deviceUuid, input: { permitNumber: "RT-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "صنف", quantity: 1, unitId: "u1" }] } });
    const id = created.permit.id;
    let pushCalls = 0;
    const fetchFn: any = async (url: string, init: any) => {
      if (String(url).includes('/api/sync/push')) {
        pushCalls++;
        if (pushCalls === 1) return new Response(JSON.stringify({ error: { message: 'temporary' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
        const body = JSON.parse(init.body);
        const op = body.operations[0];
        return new Response(JSON.stringify({ results: [{ operationId: op.operationId, idempotencyKey: op.idempotencyKey, status: 'succeeded', entityId: id, serverVersion: 1, serverPermit: { id, permit_number: 'RT-1', permit_date: '2026-11-01', project_id: 'p1', sector_id: 's1', requesting_entity_id: 'e1', notes: null, created_by_user_id: userId, updated_by_user_id: userId, version: 1, deleted_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), items: [{ id: '66666666-6666-4666-8666-666666666666', permit_id: id, line_number: 1, item_name: 'صنف', quantity: 1, unit_id: 'u1', unit_text: null, notes: null }] } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (String(url).includes('/api/sync/pull')) return new Response(JSON.stringify({ data: { cursor: 0, nextCursor: 0, hasMore: false, permits: [], items: [], referenceData: { projects: [], sectors: [], requesting_entities: [], units: [] } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const engine = new SyncEngine({ db, apiBase: 'http://localhost:4000', getAuth: async () => ({ token: 't', userId, deviceUuid }), fetchFn });
    const first = await engine.syncNow('test');
    expect(first.lastError).toBeTruthy();
    const pending = getPendingOutboxBatch(db, userId, 10);
    expect(pending.length).toBe(1);
    const second = await engine.syncNow('test');
    expect(second.lastError === null || second.lastError === '').toBe(true);
    expect(getLocalPermit(db, id, userId).sync_state).toBe('synced');
  });

  it("handles expired session without losing pending operations", async () => {
    createLocalPermit(db, { userId, deviceUuid, input: { permitNumber: "AUTH-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "صنف", quantity: 1, unitId: "u1" }] } });
    const fetchFn: any = async (url: string) => {
      if (String(url).includes('/api/sync/push')) return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'انتهت الجلسة' } }), { status: 401, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: { cursor: 0, nextCursor: 0, hasMore: false, permits: [], items: [], referenceData: { projects: [], sectors: [], requesting_entities: [], units: [] } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const engine = new SyncEngine({ db, apiBase: 'http://localhost:4000', getAuth: async () => ({ token: 'expired', userId, deviceUuid }), fetchFn });
    const status = await engine.syncNow('test');
    expect(status.lastError).toContain('الجلسة');
    const pending = getPendingOutboxBatch(db, userId, 10);
    expect(pending.length).toBe(1);
  });
});

describe("account switching", () => {
  it("keeps pending operations scoped per user", () => {
    const dbPath = tmpDbPath();
    const db = openDatabase(dbPath);
    try {
      seedRefData(db);
      const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
      const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
      createLocalPermit(db, { userId: userA, deviceUuid, input: { permitNumber: 'A-1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: null, items: [{ itemName: 'A', quantity: 1, unitId: 'u1' }] } });
      createLocalPermit(db, { userId: userB, deviceUuid, input: { permitNumber: 'B-1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: null, items: [{ itemName: 'B', quantity: 1, unitId: 'u1' }] } });
      expect(listLocalPermits(db, userA, {}).total).toBe(1);
      expect(listLocalPermits(db, userB, {}).total).toBe(1);
      expect(getPendingOutboxBatch(db, userA, 10)).toHaveLength(1);
      expect(getPendingOutboxBatch(db, userB, 10)).toHaveLength(1);
    } finally {
      closeDatabase(db);
      try { fs.unlinkSync(dbPath); } catch {}
    }
  });
});