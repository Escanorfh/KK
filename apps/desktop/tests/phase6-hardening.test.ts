import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { openDatabase, closeDatabase, getSyncMeta } from "../electron/db/index";
import { createLocalPermit, updateLocalPermit, deleteLocalPermit, listLocalPermits, getLocalPermit } from "../electron/db/local-permits";
import { getPendingOutboxBatch, resetProcessingToPending } from "../electron/db/outbox";
import { applyPulledReferenceData, applyPulledPermits } from "../electron/db/sync-apply";
import { SyncEngine } from "../electron/sync/engine";
import { buildLocalExport, listLocalImportHistory, commitLocalImport, TEMPLATE_COLUMNS, TEMPLATE_SHEET } from "../electron/db/local-excel";
import { getLocalPermitReports } from "../electron/db/local-reports";

function tmpDbPath() {
  const dir = path.join(process.env.TEMP || os.tmpdir(), "sarf-desktop-phase6-tests");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `test-${Date.now()}-${Math.random().toString(16).slice(2)}.sqlite`);
}

const userA = "11111111-1111-4111-8111-111111111111";
const userB = "22222222-2222-4222-8222-222222222222";
const deviceUuid = "33333333-3333-4333-8333-333333333333";

function seedRefData(db: any) {
  applyPulledReferenceData(db, {
    projects: [{ id: "p1", name: "مشروع 1", is_active: 1, deleted_at: null, sync_seq: 1 }],
    sectors: [{ id: "s1", name: "قطاع 1", is_active: 1, deleted_at: null, sync_seq: 2 }],
    requesting_entities: [{ id: "e1", name: "جهة 1", is_active: 1, deleted_at: null, sync_seq: 3 }],
    units: [{ id: "u1", name: "قطعة", is_active: 1, deleted_at: null, sync_seq: 4 }],
  });
}

async function makeWorkbook(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(TEMPLATE_SHEET, { views: [{ rightToLeft: true }] });
  ws.addRow(TEMPLATE_COLUMNS.map((c) => c.header) as unknown as string[]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function row(overrides: Record<string, unknown> = {}) {
  const headers = TEMPLATE_COLUMNS.map((c) => c.header) as unknown as string[];
  const base: Record<string, unknown> = {
    groupKey: "G-001", permitNumber: "1001", permitDate: "2026-11-01", project: "مشروع 1", sector: "قطاع 1",
    requestingEntity: "جهة 1", permitNotes: "", itemName: "صنف 1", quantity: 1, unit: "قطعة", itemNotes: "",
  };
  return headers.map((h) => {
    const key = TEMPLATE_COLUMNS.find((c) => c.header === h)!.key;
    return overrides[h] ?? overrides[key] ?? base[key] ?? "";
  });
}

describe("Phase 6 - hardening", () => {
  let db: any;
  let dbPath: string;

  beforeEach(() => {
    dbPath = tmpDbPath();
    db = openDatabase(dbPath);
    seedRefData(db);
  });

  afterEach(() => {
    try { closeDatabase(db); } catch {}
    for (const suffix of ["", "-wal", "-shm"]) {
      try { fs.unlinkSync(dbPath + suffix); } catch {}
    }
  });

  it("D1: updateLocalPermit does not overwrite an in-flight processing outbox op", () => {
    const created = createLocalPermit(db, {
      userId: userA, deviceUuid,
      input: { permitNumber: "P-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "أ", quantity: 1, unitId: "u1" }] },
    });
    const id = created.permit.id;
    const opBefore = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=?").get(id) as any;
    db.prepare("UPDATE outbox_operations SET status='processing', last_attempt_at=datetime('now') WHERE id=?").run(opBefore.id);

    expect(() => updateLocalPermit(db, {
      id, userId: userA, deviceUuid,
      input: { permitNumber: "P-1-EDIT", permitDate: "2026-11-02", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: "changed", items: [{ itemName: "ب", quantity: 2, unitId: "u1" }] },
    })).toThrow("OP_IN_FLIGHT");

    const opAfter = db.prepare("SELECT * FROM outbox_operations WHERE id=?").get(opBefore.id) as any;
    expect(opAfter.status).toBe("processing");
    expect(JSON.parse(opAfter.payload_json).permitNumber).toBe("P-1");
    expect(JSON.parse(opAfter.payload_json).items[0].itemName).toBe("أ");

    const permit = getLocalPermit(db, id, userA);
    expect(permit.permit_number).toBe("P-1");
    expect(permit.items[0].item_name).toBe("أ");
  });

  it("D1: deleteLocalPermit does not remove an in-flight processing outbox op", () => {
    const created = createLocalPermit(db, {
      userId: userA, deviceUuid,
      input: { permitNumber: "P-DEL", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "صنف", quantity: 1, unitId: "u1" }] },
    });
    const id = created.permit.id;
    db.prepare("UPDATE outbox_operations SET status='processing' WHERE entity_id=?").run(id);

    expect(() => deleteLocalPermit(db, { id, userId: userA, deviceUuid })).toThrow("OP_IN_FLIGHT");

    const ops = db.prepare("SELECT * FROM outbox_operations WHERE entity_id=?").all(id) as any[];
    expect(ops).toHaveLength(1);
    expect(ops[0].status).toBe("processing");
    expect(ops[0].operation_type).toBe("create");
    const permit = getLocalPermit(db, id, userA);
    expect(permit.deleted_at).toBeNull();
  });

  it("D1: processing update op is not coalesced/overwritten", () => {
    db.prepare(`INSERT INTO local_permits (id,permit_number,permit_date,project_id,sector_id,requesting_entity_id,notes,created_by_user_id,updated_by_user_id,base_server_version,server_version,local_version,sync_state,created_at,updated_at)
      VALUES ('44444444-4444-4444-8444-444444444444','S-1','2026-11-01','p1','s1','e1',NULL,?,?,1,1,1,'synced',datetime('now'),datetime('now'))`).run(userA, userA);
    db.prepare(`INSERT INTO local_permit_items (id,permit_id,line_number,item_name,quantity,unit_id,unit_text,notes) VALUES ('55555555-5555-4555-8555-555555555555','44444444-4444-4444-8444-444444444444',1,'قديم',1,'u1',NULL,NULL)`).run();
    db.prepare(`INSERT INTO outbox_operations (id,idempotency_key,device_uuid,user_id,entity_type,entity_id,operation_type,payload_json,base_server_version,local_seq,status,created_at)
      VALUES ('66666666-6666-4666-8666-666666666666','77777777-7777-4777-8777-777777777777',?,'${userA}','disbursement_permit','44444444-4444-4444-8444-444444444444','update','{"permitNumber":"S-1","items":[{"itemName":"قديم"}]}',1,1,'processing',datetime('now'))`).run(deviceUuid);

    expect(() => updateLocalPermit(db, {
      id: '44444444-4444-4444-8444-444444444444', userId: userA, deviceUuid, baseServerVersion: 1,
      input: { permitNumber: 'S-1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: 'x', items: [{ itemName: 'جديد', quantity: 2, unitId: 'u1' }] },
    })).toThrow("OP_IN_FLIGHT");

    const op = db.prepare("SELECT * FROM outbox_operations WHERE id='66666666-6666-4666-8666-666666666666'").get() as any;
    expect(op.status).toBe("processing");
    expect(JSON.parse(op.payload_json).items[0].itemName).toBe("قديم");
  });

  it("clamps negative/oversized local permit list limit to [1,500]", () => {
    for (let i = 0; i < 3; i++) {
      createLocalPermit(db, {
        userId: userA, deviceUuid,
        input: { permitNumber: `L-${i}`, permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "x", quantity: 1, unitId: "u1" }] },
      });
    }
    expect(listLocalPermits(db, userA, { limit: -5 }).data.length).toBe(1);
    expect(listLocalPermits(db, userA, { limit: 0 }).data.length).toBe(1);
    expect(listLocalPermits(db, userA, { limit: 999999 }).data.length).toBe(3);
    expect(listLocalPermits(db, userA, { limit: 2 }).data.length).toBe(2);
    expect(listLocalPermits(db, userA, { limit: 2, offset: -10 }).data.length).toBe(2);
  });

  it("D6: local export/history/reports are scoped to active user", async () => {
    await commitLocalImport(db, await makeWorkbook([row()]), "a.xlsx", crypto.randomUUID(), "import_valid", userA, deviceUuid);
    await commitLocalImport(db, await makeWorkbook([row({ مفتاح_المجموعة: "G-B", رقم_الإذن: "2002" })]), "b.xlsx", crypto.randomUUID(), "import_valid", userB, deviceUuid);

    const histA = listLocalImportHistory(db, userA, 20);
    const histB = listLocalImportHistory(db, userB, 20);
    expect(histA.data).toHaveLength(1);
    expect(histB.data).toHaveLength(1);
    expect(histA.data[0].file_name).toBe("a.xlsx");
    expect(histB.data[0].file_name).toBe("b.xlsx");

    const expA = await buildLocalExport(db, userA, {});
    const wbA = new ExcelJS.Workbook();
    await wbA.xlsx.load(expA as any);
    const wsA = wbA.getWorksheet("أذونات_الصرف")!;
    expect(wsA.rowCount).toBe(2); // header + 1 row
    expect(wsA.getCell("A2").value).toBe("1001");

    const expB = await buildLocalExport(db, userB, {});
    const wbB = new ExcelJS.Workbook();
    await wbB.xlsx.load(expB as any);
    const wsB = wbB.getWorksheet("أذونات_الصرف")!;
    expect(wsB.rowCount).toBe(2);
    expect(wsB.getCell("A2").value).toBe("2002");

    const reportA = getLocalPermitReports(db, userA, {});
    const reportB = getLocalPermitReports(db, userB, {});
    expect(reportA.totalPermits).toBe(1);
    expect(reportB.totalPermits).toBe(1);
  });

  it("sync-apply reference cache only overwrites when incoming sync_seq is newer", () => {
    applyPulledReferenceData(db, {
      projects: [{ id: "p1", name: "مشروع 1 - جديد", is_active: 1, deleted_at: null, sync_seq: 0 }],
      sectors: [], requesting_entities: [], units: [],
    });
    const p1 = db.prepare("SELECT name, sync_seq FROM cached_projects WHERE id='p1'").get() as any;
    expect(p1.name).toBe("مشروع 1"); // seq 1 existing, incoming 0 must not overwrite
    expect(p1.sync_seq).toBe(1);

    applyPulledReferenceData(db, {
      projects: [{ id: "p1", name: "مشروع 1 - أحدث", is_active: 1, deleted_at: null, sync_seq: 2 }],
      sectors: [], requesting_entities: [], units: [],
    });
    const p1b = db.prepare("SELECT name, sync_seq FROM cached_projects WHERE id='p1'").get() as any;
    expect(p1b.name).toBe("مشروع 1 - أحدث");
    expect(p1b.sync_seq).toBe(2);
  });

  it("sync-apply handles malformed reference rows without aborting whole pull", () => {
    applyPulledReferenceData(db, {
      projects: [
        { id: "p-bad" }, // malformed: missing name
        null as any,
        { id: "p-ok", name: "مشروع صالح", is_active: 1, deleted_at: null, sync_seq: 10 },
      ],
      sectors: [], requesting_entities: [], units: [],
    });
    const ok = db.prepare("SELECT name FROM cached_projects WHERE id='p-ok'").get() as any;
    expect(ok?.name).toBe("مشروع صالح");
    const bad = db.prepare("SELECT name FROM cached_projects WHERE id='p-bad'").get() as any;
    expect(bad).toBeUndefined();
  });
});

describe("Phase 6 - sync engine hardening", () => {
  let db: any;
  let dbPath: string;
  beforeEach(() => { dbPath = tmpDbPath(); db = openDatabase(dbPath); seedRefData(db); });
  afterEach(() => { try { closeDatabase(db); } catch {} for (const s of ["","-wal","-shm"]) { try { fs.unlinkSync(dbPath+s); } catch {} } });

  it("stop() aborts/waits for in-flight sync before close", async () => {
    let releasePush!: () => void;
    const pushGate = new Promise<void>((r) => { releasePush = r; });
    let pushStarted = false;
    const fetchFn: any = async (url: string) => {
      if (String(url).includes('/api/sync/push')) {
        pushStarted = true;
        await pushGate;
        return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: { cursor: 0, nextCursor: 0, hasMore: false, permits: [], items: [], referenceData: { projects: [], sectors: [], requesting_entities: [], units: [] } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };

    // Seed a pending outbox operation so the push request actually fires and blocks on pushGate.
    createLocalPermit(db, {
      userId: userA, deviceUuid,
      input: { permitNumber: "STOP-1", permitDate: "2026-11-01", projectId: "p1", sectorId: "s1", requestingEntityId: "e1", notes: null, items: [{ itemName: "صنف", quantity: 1, unitId: "u1" }] },
    });

    const engine = new SyncEngine({ db, apiBase: 'http://localhost:4000', getAuth: async () => ({ token: 't', userId: userA, deviceUuid }), fetchFn });
    const syncPromise = engine.syncNow('test');
    for (let i = 0; i < 50 && !pushStarted; i++) await new Promise((r) => setTimeout(r, 5));
    expect(pushStarted).toBe(true);

    let stopped = false;
    const stopPromise = engine.stop().then(() => { stopped = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(stopped).toBe(false); // still waiting for in-flight
    releasePush();
    await stopPromise;
    expect(stopped).toBe(true);
    await syncPromise; // should resolve
  });

  it("resetProcessingToPending is scoped and does not reset unrelated users' processing ops", async () => {
    // Create processing ops for two users
    createLocalPermit(db, { userId: userA, deviceUuid, input: { permitNumber: 'A1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: null, items: [{ itemName: 'A', quantity: 1, unitId: 'u1' }] } });
    createLocalPermit(db, { userId: userB, deviceUuid, input: { permitNumber: 'B1', permitDate: '2026-11-01', projectId: 'p1', sectorId: 's1', requestingEntityId: 'e1', notes: null, items: [{ itemName: 'B', quantity: 1, unitId: 'u1' }] } });
    db.prepare("UPDATE outbox_operations SET status='processing'").run();

    resetProcessingToPending(db, userA);
    const aOps = db.prepare("SELECT status FROM outbox_operations WHERE user_id=?").all(userA) as any[];
    const bOps = db.prepare("SELECT status FROM outbox_operations WHERE user_id=?").all(userB) as any[];
    expect(aOps.every((o) => o.status === 'pending')).toBe(true);
    expect(bOps.every((o) => o.status === 'processing')).toBe(true);
  });

  it("20-page pull cap reports partial status/lastError and does not set last_success_at", async () => {
    let pullCalls = 0;
    const fetchFn: any = async (url: string) => {
      if (String(url).includes('/api/sync/push')) return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (String(url).includes('/api/sync/pull')) {
        pullCalls++;
        return new Response(JSON.stringify({
          data: {
            cursor: pullCalls - 1,
            nextCursor: pullCalls,
            hasMore: true, // always more
            permits: [],
            items: [],
            referenceData: { projects: [], sectors: [], requesting_entities: [], units: [] },
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };

    const engine = new SyncEngine({ db, apiBase: 'http://localhost:4000', getAuth: async () => ({ token: 't', userId: userA, deviceUuid }), fetchFn });
    const status = await engine.syncNow('test');
    expect(pullCalls).toBe(20);
    expect(status.lastSuccessAt).toBeNull();
    expect(status.lastError).toContain("جزئية");
    // cursor should still advance for applied pages
    expect(getSyncMeta(db, `pull_cursor:${userA}`)).toBe('20');
  });
});
