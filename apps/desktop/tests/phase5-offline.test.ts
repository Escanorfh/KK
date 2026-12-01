import { describe, it, expect, beforeEach, afterEach } from "vitest";
import ExcelJS from "exceljs";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, closeDatabase, getMeta } from "../electron/db/index";
import { applyPulledReferenceData } from "../electron/db/sync-apply";
import { TEMPLATE_COLUMNS, TEMPLATE_SHEET, buildLocalPreview, commitLocalImport, buildLocalExport, listLocalImportHistory } from "../electron/db/local-excel";
import { getLocalPermitReports } from "../electron/db/local-reports";

const HEADERS = TEMPLATE_COLUMNS.map((c) => c.header) as unknown as string[];
const userId = "11111111-1111-4111-8111-111111111111";
const deviceUuid = "22222222-2222-4222-8222-222222222222";

function tmpDbPath() {
  const dir = path.join(process.env.TEMP || os.tmpdir(), "sarf-desktop-phase5-tests");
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

async function makeWorkbook(rows: unknown[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(TEMPLATE_SHEET, { views: [{ rightToLeft: true }] });
  ws.addRow(HEADERS);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function row(overrides: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    groupKey: "G-001", permitNumber: "1001", permitDate: "2026-11-01", project: "مشروع 1", sector: "قطاع 1",
    requestingEntity: "جهة 1", permitNotes: "ملاحظة", itemName: "صنف 1", quantity: 2, unit: "قطعة", itemNotes: "ملاحظة صنف",
  };
  return HEADERS.map((h) => {
    const key = TEMPLATE_COLUMNS.find((c) => c.header === h)!.key;
    return overrides[h] ?? overrides[key] ?? base[key] ?? "";
  });
}

async function loadWorkbook(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  return wb;
}

describe("Phase 5 - offline Excel import/export with Outbox", () => {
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

  it("previews locally without writing permits", async () => {
    const buf = await makeWorkbook([row(), row({ اسم_الصنف: "صنف 2" })]);
    const opId = crypto.randomUUID();
    const preview = await buildLocalPreview(db, buf, "import.xlsx", opId);
    expect(preview.operationId).toBe(opId);
    expect(preview.validPermitCount).toBe(1);
    expect(preview.validPermits[0].items).toHaveLength(2);
    const count = db.prepare("SELECT COUNT(*) as c FROM local_permits").get() as any;
    expect(count.c).toBe(0);
  });

  it("commits valid permits into SQLite and outbox atomically, accepting duplicate paper numbers", async () => {
    const buf = await makeWorkbook([
      row(),
      row({ مفتاح_المجموعة: "G-002", اسم_الصنف: "صنف 2" }),
    ]);
    const opId = crypto.randomUUID();
    const result = await commitLocalImport(db, buf, "import.xlsx", opId, "import_valid", userId, deviceUuid);
    expect(result.status).toBe("committed");
    expect(result.acceptedPermitCount).toBe(2);

    const permits = db.prepare("SELECT id, permit_number, sync_state FROM local_permits ORDER BY created_at ASC").all() as any[];
    expect(permits).toHaveLength(2);
    expect(permits.map((p) => p.permit_number)).toEqual(["1001", "1001"]);
    expect(permits.every((p) => p.sync_state === "pending_create")).toBe(true);
    const items = db.prepare("SELECT COUNT(*) as c FROM local_permit_items").get() as any;
    expect(items.c).toBe(2);
    const outbox = db.prepare("SELECT * FROM outbox_operations ORDER BY local_seq ASC").all() as any[];
    expect(outbox).toHaveLength(2);
    expect(outbox.every((o) => o.operation_type === "create" && o.status === "pending")).toBe(true);
    expect(outbox[0].device_uuid).toBe(deviceUuid);
    expect(JSON.parse(outbox[0].payload_json).permitNumber).toBe("1001");

    const history = listLocalImportHistory(db, userId);
    expect(history.data[0].operation_id).toBe(opId);
    expect(history.data[0].status).toBe("committed");
    expect(history.data[0].local).toBe(true);
    expect(getMeta(db, `import_duplicate:${opId}`)).toBe("committed");
  });

  it("rejects duplicate commit of the same operation id", async () => {
    const buf = await makeWorkbook([row()]);
    const opId = crypto.randomUUID();
    await commitLocalImport(db, buf, "import.xlsx", opId, "import_valid", userId, deviceUuid);
    await expect(commitLocalImport(db, buf, "import.xlsx", opId, "import_valid", userId, deviceUuid)).rejects.toMatchObject({ code: "DUPLICATE_IMPORT" });
    const permits = db.prepare("SELECT COUNT(*) as c FROM local_permits").get() as any;
    expect(permits.c).toBe(1);
  });

  it("cancels without local writes and records local history", async () => {
    const buf = await makeWorkbook([row()]);
    const opId = crypto.randomUUID();
    const result = await commitLocalImport(db, buf, "import.xlsx", opId, "cancel", userId, deviceUuid);
    expect(result.status).toBe("cancelled");
    expect(db.prepare("SELECT COUNT(*) as c FROM local_permits").get()).toMatchObject({ c: 0 });
    expect(listLocalImportHistory(db, userId).data[0].status).toBe("cancelled");
  });

  it("rejects unknown references and duplicate rows while importing valid rows only", async () => {
    const buf = await makeWorkbook([
      row({ مفتاح_المجموعة: "OK", رقم_الإذن: "2001", اسم_الصنف: "صالح" }),
      row({ مفتاح_المجموعة: "BAD", رقم_الإذن: "2002", المشروع: "مشروع غير معروف" }),
      row({ مفتاح_المجموعة: "DUP", رقم_الإذن: "2003", اسم_الصنف: "مكرر" }),
      row({ مفتاح_المجموعة: "DUP", رقم_الإذن: "2003", اسم_الصنف: "مكرر" }),
    ]);
    const preview = await buildLocalPreview(db, buf, "import.xlsx", crypto.randomUUID());
    expect(preview.validPermitCount).toBe(1);
    expect(preview.invalidRowCount).toBe(3);
    expect(preview.errors.some((e) => e.message.includes("غير معروف"))).toBe(true);
    expect(preview.errors.some((e) => e.message.includes("صف مكرر"))).toBe(true);

    const result = await commitLocalImport(db, buf, "import.xlsx", crypto.randomUUID(), "import_valid", userId, deviceUuid);
    expect(result.acceptedPermitCount).toBe(1);
    expect(db.prepare("SELECT permit_number FROM local_permits").get()).toMatchObject({ permit_number: "2001" });
  });

  it("exports local Arabic data with numeric quantities and local report labels", async () => {
    const buf = await makeWorkbook([
      row({ مفتاح_المجموعة: "R1", رقم_الإذن: "3001", تاريخ_الإذن: "2026-11-02", الكمية: 3 }),
      row({ مفتاح_المجموعة: "R2", رقم_الإذن: "3002", تاريخ_الإذن: "2026-11-01", الكمية: 4, الوحدة: "", اسم_الصنف: "بدون وحدة" }),
    ]);
    await commitLocalImport(db, buf, "import.xlsx", crypto.randomUUID(), "import_valid", userId, deviceUuid);

    const exported = await buildLocalExport(db, userId, {});
    const wb = await loadWorkbook(exported);
    const ws = wb.getWorksheet("أذونات_الصرف")!;
    expect(ws.getCell("H2").value).toBe("صنف 1");
    expect(typeof ws.getCell("I2").value).toBe("number");
    expect(ws.getCell("N2").value).toBe("pending_create");

    const report = getLocalPermitReports(db, userId, {});
    expect(report.totalPermits).toBe(2);
    expect(report.isLocal).toBe(true);
    expect(report.quantityByUnit).toHaveLength(1);
    expect(report.quantityByUnit[0].total_quantity).toBe(3);
    expect(report.notes.join(" ")).toContain("محلية");
  });
});
