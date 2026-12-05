import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import ExcelJS from "exceljs";
import crypto from "node:crypto";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";
import { hashPassword } from "../src/services/password";
import { createUser } from "../src/repositories/user.repository";
import { query } from "@disbursement/database";
import { TEMPLATE_COLUMNS, TEMPLATE_SHEET } from "../src/services/excel.service";

const HEADERS = TEMPLATE_COLUMNS.map((c) => c.header) as unknown as string[];

async function seedUserAndLogin(username = "excel_user", password = "StrongPass123!") {
  const passwordHash = await hashPassword(password);
  const user = await createUser({ username, passwordHash, displayName: username, status: "active" });
  const login = await api().post("/api/auth/login").send({ username, password });
  return { user, cookie: login.headers["set-cookie"] as string[] };
}

async function seedReferenceData(cookie: string[]) {
  const project = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع ألف" });
  const project2 = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع باء" });
  const sector = await api().post("/api/reference-data/sectors").set("Cookie", cookie).send({ name: "قطاع 1" });
  const entity = await api().post("/api/reference-data/requesting-entities").set("Cookie", cookie).send({ name: "ورشة الموقع" });
  const unit = await api().post("/api/reference-data/units").set("Cookie", cookie).send({ name: "قطعة" });
  return {
    project: project.body.data,
    project2: project2.body.data,
    sector: sector.body.data,
    entity: entity.body.data,
    unit: unit.body.data,
  };
}

async function makeWorkbook(rows: unknown[][], headers: string[] = HEADERS) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(TEMPLATE_SHEET, { views: [{ rightToLeft: true }] });
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

type Refs = Awaited<ReturnType<typeof seedReferenceData>>;

function row(refs: Refs, overrides: Partial<Record<string, unknown>> = {}) {
  const base = {
    groupKey: "G-001",
    permitNumber: "1001",
    permitDate: "2026-11-01",
    project: refs.project.name,
    sector: refs.sector.name,
    requestingEntity: refs.entity.name,
    permitNotes: "ملاحظة عربية",
    itemName: "صنف عربي",
    quantity: 2,
    unit: refs.unit.name,
    itemNotes: "ملاحظة صنف",
  };
  return HEADERS.map((h) => {
    const key = TEMPLATE_COLUMNS.find((c) => c.header === h)!.key;
    return overrides[key] ?? base[key as keyof typeof base] ?? "";
  });
}

async function upload(path: string, buffer: Buffer, operationId: string, mode?: "cancel" | "import_valid", cookie?: string[]) {
  let req = api()
    .post(path)
    .field("operationId", operationId);
  if (mode) req = req.field("mode", mode);
  if (cookie) req = req.set("Cookie", cookie);
  return req.attach("file", buffer, "import.xlsx");
}

async function download(path: string, cookie: string[]): Promise<Buffer> {
  const res = await api()
    .get(path)
    .set("Cookie", cookie)
    .expect("Content-Type", /spreadsheetml/)
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => callback(null, Buffer.concat(chunks)));
    });
  expect(res.status).toBe(200);
  return res.body as Buffer;
}

async function loadWorkbook(buffer: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  return wb;
}

describe("Phase 5 - Excel import/export and reporting", () => {
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); });
  afterAll(async () => { await disconnectDb(); });

  it("requires authentication for excel and report endpoints", async () => {
    expect((await api().get("/api/excel/template")).status).toBe(401);
    expect((await api().get("/api/excel/import/history")).status).toBe(401);
    expect((await api().get("/api/excel/export/permits")).status).toBe(401);
    expect((await api().get("/api/reports/permits")).status).toBe(401);
    expect((await api().post("/api/excel/import/preview")).status).toBe(401);
  });

  it("downloads a stable Arabic template", async () => {
    const { cookie } = await seedUserAndLogin();
    const buf = await download("/api/excel/template", cookie);
    expect(buf.subarray(0, 2).toString()).toBe("PK");
    const wb = await loadWorkbook(buf);
    const ws = wb.getWorksheet(TEMPLATE_SHEET);
    expect(ws).toBeTruthy();
    expect(ws!.getRow(1).values).toEqual(expect.arrayContaining(HEADERS));
    expect(ws!.getRow(1).values).toContain("أمر الصرف");
    expect(ws!.getRow(1).values).toContain("مسجل الطلب");
    expect(wb.getWorksheet("تعليمات")).toBeTruthy();
  });

  it("rejects invalid file formats and malformed workbooks", async () => {
    const { cookie } = await seedUserAndLogin();
    const bad = await api().post("/api/excel/import/preview").set("Cookie", cookie).attach("file", Buffer.from("not excel"), "notes.txt");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_FILE_TYPE");

    const renamed = Buffer.from("not excel");
    const fake = await upload("/api/excel/import/preview", renamed, crypto.randomUUID(), undefined, cookie);
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe("INVALID_EXCEL");
  });

  it("rejects oversized upload", async () => {
    const { cookie } = await seedUserAndLogin();
    const big = Buffer.alloc(5 * 1024 * 1024 + 10, 0x50);
    const res = await upload("/api/excel/import/preview", big, crypto.randomUUID(), undefined, cookie);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("FILE_TOO_LARGE");
  });

  it("reports missing required headers without persisting", async () => {
    const { cookie } = await seedUserAndLogin();
    const buf = await makeWorkbook([], ["عمود", "آخر"]);
    const res = await upload("/api/excel/import/preview", buf, crypto.randomUUID(), undefined, cookie);
    expect(res.status).toBe(200);
    expect(res.body.data.errors[0].message).toContain("الأعمدة المطلوبة مفقودة");
    const permits = await query("SELECT COUNT(*)::int AS count FROM disbursement_permits");
    expect(permits.rows[0].count).toBe(0);
  });

  it("previews then imports valid permits, accepting duplicate paper numbers and multiple items", async () => {
    const { user, cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const opId = crypto.randomUUID();
    const buf = await makeWorkbook([
      row(refs, { permitDate: "2026-11-01" }),
      row(refs, { permitDate: "2026-11-01", itemName: "صنف ثانٍ", quantity: 1 }),
      row(refs, { groupKey: "G-002", permitNumber: "1001", permitDate: "2026-11-02", itemName: "إذن مطابق للرقم الورقي", quantity: 3 }),
    ]);

    const preview = await upload("/api/excel/import/preview", buf, opId, undefined, cookie);
    expect(preview.status).toBe(200);
    expect(preview.body.data.operationId).toBe(opId);
    expect(preview.body.data.totalRows).toBe(3);
    expect(preview.body.data.validPermitCount).toBe(2);
    expect(preview.body.data.invalidRowCount).toBe(0);
    expect(preview.body.data.warnings.every((w: string) => !w.includes("مكرر"))).toBe(true);

    const before = await query("SELECT COUNT(*)::int AS count FROM disbursement_permits");
    expect(before.rows[0].count).toBe(0); // preview must not persist

    const commit = await upload("/api/excel/import/commit", buf, opId, "import_valid", cookie);
    expect(commit.status).toBe(200);
    expect(commit.body.data.status).toBe("committed");
    expect(commit.body.data.acceptedPermitCount).toBe(2);
    expect(commit.body.data.createdPermitIds).toHaveLength(2);

    const permits = await query<{ id: string; permit_number: string }>("SELECT id, permit_number FROM disbursement_permits ORDER BY permit_date ASC");
    expect(permits.rows).toHaveLength(2);
    expect(permits.rows.map((r) => r.permit_number)).toEqual(["1001", "1001"]);

    const items = await query<{ permit_id: string }>("SELECT permit_id FROM disbursement_items");
    expect(items.rows.filter((r) => r.permit_id === permits.rows[0].id)).toHaveLength(2);
    expect(items.rows.filter((r) => r.permit_id === permits.rows[1].id)).toHaveLength(1);

    const history = await api().get("/api/excel/import/history").set("Cookie", cookie);
    expect(history.body.data[0].operation_id).toBe(opId);
    expect(history.body.data[0].status).toBe("committed");
    expect(history.body.data[0].user_display_name).toBe(user.username);

    const audits = await query<{ action: string }>("SELECT action FROM audit_logs WHERE action LIKE 'import.%'");
    expect(audits.rows.map((r) => r.action).sort()).toEqual(["import.committed", "import.started"]);
  });

  it("imports free-text projects and keeps duplicate rows as warnings while rejecting invalid dates and quantities", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const buf = await makeWorkbook([
      row(refs, { permitNumber: "2001", itemName: "صنف صالح", quantity: 1 }),
      row(refs, { permitNumber: "2002", permitDate: "2026-99-99" }),
      row(refs, { permitNumber: "2003", quantity: "-4" }),
      row(refs, { permitNumber: "2004", project: "مشروع غير مسجل" }),
      row(refs, { permitNumber: "2005", itemName: "صف مكرر" }),
      row(refs, { permitNumber: "2005", itemName: "صف مكرر" }),
    ]);
    const opId = crypto.randomUUID();
    const preview = await upload("/api/excel/import/preview", buf, opId, undefined, cookie);
    expect(preview.body.data.invalidRowCount).toBe(2);
    expect(preview.body.data.validPermitCount).toBe(3);
    const messages = preview.body.data.errors.map((e: any) => `${e.field}:${e.message}`).join(" | ");
    expect(messages).toContain("التاريخ غير صالح");
    expect(messages).toContain("الكمية يجب أن تكون رقمًا");
    expect(messages).not.toContain("المشروع غير معروف");
    expect(preview.body.data.warnings.some((w: string) => w.includes("مطابق"))).toBe(true);

    const commit = await upload("/api/excel/import/commit", buf, opId, "import_valid", cookie);
    expect(commit.body.data.status).toBe("committed");
    expect(commit.body.data.acceptedPermitCount).toBe(3);
    expect(commit.body.data.rejectedRowCount).toBe(2);
    const permits = await query<{ permit_number: string; project_text: string }>("SELECT permit_number, project_text FROM disbursement_permits ORDER BY permit_number");
    expect(permits.rows.map((r) => r.permit_number)).toEqual(["2001", "2004", "2005"]);
    expect(permits.rows.find((r) => r.permit_number === "2004")?.project_text).toBe("مشروع غير مسجل");
  });

  it("cancels full batch without persisting and records history", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const buf = await makeWorkbook([row(refs)]);
    const opId = crypto.randomUUID();
    const res = await upload("/api/excel/import/commit", buf, opId, "cancel", cookie);
    expect(res.body.data.status).toBe("cancelled");
    expect(res.body.data.acceptedPermitCount).toBe(0);
    const permits = await query("SELECT COUNT(*)::int AS count FROM disbursement_permits");
    expect(permits.rows[0].count).toBe(0);
    const history = await api().get("/api/excel/import/history").set("Cookie", cookie);
    expect(history.body.data[0].status).toBe("cancelled");
  });

  it("rolls back all permits when a later item insert fails", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    await query(`CREATE OR REPLACE FUNCTION reject_fail_item() RETURNS trigger AS $$ BEGIN IF NEW.item_name = 'فشل' THEN RAISE EXCEPTION 'forced failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await query("DROP TRIGGER IF EXISTS reject_fail_item_trigger ON disbursement_items");
    await query("CREATE TRIGGER reject_fail_item_trigger BEFORE INSERT ON disbursement_items FOR EACH ROW EXECUTE FUNCTION reject_fail_item()");
    try {
      const buf = await makeWorkbook([
        row(refs, { groupKey: "OK", permitNumber: "3001", itemName: "قبل الفشل" }),
        row(refs, { groupKey: "FAIL", permitNumber: "3002", itemName: "فشل" }),
      ]);
      const res = await upload("/api/excel/import/commit", buf, crypto.randomUUID(), "import_valid", cookie);
      expect(res.status).toBe(500);
      const permits = await query("SELECT COUNT(*)::int AS count FROM disbursement_permits");
      const items = await query("SELECT COUNT(*)::int AS count FROM disbursement_items");
      const history = await query("SELECT COUNT(*)::int AS count FROM import_operations");
      expect(permits.rows[0].count).toBe(0);
      expect(items.rows[0].count).toBe(0);
      expect(history.rows[0].count).toBe(0);
    } finally {
      await query("DROP TRIGGER IF EXISTS reject_fail_item_trigger ON disbursement_items");
      await query("DROP FUNCTION IF EXISTS reject_fail_item()");
    }
  });

  it("prevents duplicate commits of the same operation id", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const buf = await makeWorkbook([row(refs, { permitNumber: "4001" })]);
    const opId = crypto.randomUUID();
    const first = await upload("/api/excel/import/commit", buf, opId, "import_valid", cookie);
    expect(first.status).toBe(200);
    const second = await upload("/api/excel/import/commit", buf, opId, "import_valid", cookie);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("DUPLICATE_IMPORT");
    const permits = await query("SELECT COUNT(*)::int AS count FROM disbursement_permits");
    expect(permits.rows[0].count).toBe(1);
  });

  it("exports filtered Arabic data with numeric quantities and formula-safe text", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const buf = await makeWorkbook([
      row(refs, { permitNumber: "5001", permitDate: "2026-11-02", itemNotes: "=SUM(1+1)", quantity: 7, itemName: "صنف عربي" }),
      row(refs, { permitNumber: "5002", permitDate: "2026-11-01", project: refs.project2.name, itemName: "صنف آخر", quantity: 9 }),
    ]);
    const commit = await upload("/api/excel/import/commit", buf, crypto.randomUUID(), "import_valid", cookie);
    expect(commit.status).toBe(200);

    const allBuffer = await download("/api/excel/export/permits", cookie);
    const allWb = await loadWorkbook(allBuffer);
    const allWs = allWb.getWorksheet("أذونات_الصرف")!;
    expect(allWs.rowCount).toBe(3); // header + two item rows
    expect(allWs.getRow(1).values).toEqual(expect.arrayContaining(HEADERS));

    const filteredBuffer = await download(`/api/excel/export/permits?projectText=${encodeURIComponent(refs.project.name)}`, cookie);
    const filteredWb = await loadWorkbook(filteredBuffer);
    const filteredWs = filteredWb.getWorksheet("أذونات_الصرف")!;
    expect(filteredWs.rowCount).toBe(2);
    expect(filteredWs.getCell("B2").value).toBe("5001");
    expect(filteredWs.getCell("J2").value).toBe("'=SUM(1+1)");
    expect(typeof filteredWs.getCell("H2").value).toBe("number");
    expect(filteredWs.getCell("E2").value).toBe("صنف عربي");
    expect(String(filteredWs.getCell("L2").value)).toBe("excel_user");
  });

  it("excludes soft-deleted permits from export by default", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const buf = await makeWorkbook([row(refs, { permitNumber: "6001" }), row(refs, { groupKey: "D", permitNumber: "6002" })]);
    const commit = await upload("/api/excel/import/commit", buf, crypto.randomUUID(), "import_valid", cookie);
    const id = commit.body.data.createdPermitIds[1];
    await api().delete(`/api/permits/${id}`).set("Cookie", cookie);
    const exportedBuffer = await download("/api/excel/export/permits", cookie);
    const wb = await loadWorkbook(exportedBuffer);
    const values = wb.getWorksheet("أذونات_الصرف")!.getColumn(2).values;
    expect(values).toContain("6001");
    expect(values).not.toContain("6002");
  });

  it("produces correct report aggregates and does not mix unitless quantities", async () => {
    const { user, cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const buf = await makeWorkbook([
      row(refs, { groupKey: "R1", permitNumber: "7001", quantity: 3, project: refs.project.name }),
      row(refs, { groupKey: "R2", permitNumber: "7002", quantity: 4, project: refs.project.name }),
      row(refs, { groupKey: "R3", permitNumber: "7003", quantity: 100, unit: "", project: refs.project2.name, itemName: "صنف بلا وحدة" }),
    ]);
    await upload("/api/excel/import/commit", buf, crypto.randomUUID(), "import_valid", cookie);

    const res = await api().get("/api/reports/permits").set("Cookie", cookie);
    expect(res.status).toBe(200);
    const report = res.body.data;
    expect(report.totalPermits).toBe(3);
    expect(report.byProject.find((r: any) => r.name === refs.project.name).permit_count).toBe(2);
    expect(report.bySector.find((r: any) => r.name === refs.sector.name).permit_count).toBe(3);
    expect(report.byRequestingEntity[0].permit_count).toBe(3);
    expect(report.quantityByUnit).toHaveLength(1);
    expect(report.quantityByUnit[0].unit_name).toBe(refs.unit.name);
    expect(report.quantityByUnit[0].total_quantity).toBe(7);
    expect(report.notes.join(" ")).toContain("لا يتم دمج الكميات عبر وحدات مختلفة");

    const creatorRes = await api().get(`/api/reports/permits?creatorId=${user.id}`).set("Cookie", cookie);
    expect(creatorRes.body.data.totalPermits).toBe(3);
  });
});
