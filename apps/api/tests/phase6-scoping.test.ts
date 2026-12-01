import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";
import { hashPassword } from "../src/services/password";
import { createUser } from "../src/repositories/user.repository";
import { query } from "@disbursement/database";

const PASSWORD = "StrongPass123!";

async function seedUserAndLogin(username: string) {
  const passwordHash = await hashPassword(PASSWORD);
  const user = await createUser({ username, passwordHash, displayName: username, status: "active" });
  const login = await api().post("/api/auth/login").send({ username, password: PASSWORD });
  expect(login.status).toBe(200);
  return {
    user,
    cookie: login.headers["set-cookie"] as string[],
    token: login.body.token as string,
  };
}

async function seedReferenceData(cookie: string[]) {
  const project = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع ألف" });
  const sector = await api().post("/api/reference-data/sectors").set("Cookie", cookie).send({ name: "قطاع 1" });
  const entity = await api().post("/api/reference-data/requesting-entities").set("Cookie", cookie).send({ name: "ورشة الموقع" });
  const unit = await api().post("/api/reference-data/units").set("Cookie", cookie).send({ name: "قطعة" });
  return {
    project: project.body.data,
    sector: sector.body.data,
    entity: entity.body.data,
    unit: unit.body.data,
  };
}

function validPermit(refs: any, overrides: Record<string, unknown> = {}) {
  return {
    permitNumber: "P-001",
    permitDate: "2026-11-01",
    projectId: refs.project.id,
    sectorId: refs.sector.id,
    requestingEntityId: refs.entity.id,
    notes: "ملاحظة",
    items: [
      { itemName: "صنف 1", quantity: 2, unitId: refs.unit.id, notes: "ن1" },
      { itemName: "صنف 2", quantity: null, unitText: "علبة", notes: null },
    ],
    ...overrides,
  };
}

async function downloadWorkbook(path: string, cookie: string[]): Promise<Buffer> {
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

async function exportedRowCount(buffer: Buffer): Promise<number> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.getWorksheet("أذونات_الصرف");
  expect(ws).toBeTruthy();
  return ws!.rowCount;
}

describe("Phase 6 - owner scoping and CSRF", () => {
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); });
  afterAll(async () => { await disconnectDb(); });

  it("scopes permit list and detail to the authenticated owner", async () => {
    const a = await seedUserAndLogin("user_a");
    const b = await seedUserAndLogin("user_b");
    const refs = await seedReferenceData(a.cookie);

    const created = await api().post("/api/permits").set("Cookie", a.cookie).send(validPermit(refs, { permitNumber: "A-1" }));
    expect(created.status).toBe(201);
    const aPermitId = created.body.data.id;

    const bList = await api().get("/api/permits").set("Cookie", b.cookie);
    expect(bList.status).toBe(200);
    expect(bList.body.total).toBe(0);
    expect(bList.body.data.map((p: any) => p.id)).not.toContain(aPermitId);

    const bDetail = await api().get(`/api/permits/${aPermitId}`).set("Cookie", b.cookie);
    expect(bDetail.status).toBe(404);
    expect(bDetail.body.error.code).toBe("NOT_FOUND");

    const aList = await api().get("/api/permits").set("Cookie", a.cookie);
    expect(aList.body.total).toBe(1);
    expect(aList.body.data[0].id).toBe(aPermitId);

    const bOwn = await api().post("/api/permits").set("Cookie", b.cookie).send(validPermit(refs, { permitNumber: "B-1" }));
    expect(bOwn.status).toBe(201);
    const bListAfter = await api().get("/api/permits").set("Cookie", b.cookie);
    expect(bListAfter.body.total).toBe(1);
    expect(bListAfter.body.data.map((p: any) => p.id)).toEqual([bOwn.body.data.id]);
  });

  it("denies update and delete of another owner's permit without mutating it", async () => {
    const a = await seedUserAndLogin("owner_a");
    const b = await seedUserAndLogin("owner_b");
    const refs = await seedReferenceData(a.cookie);

    const created = await api().post("/api/permits").set("Cookie", a.cookie).send(validPermit(refs, { permitNumber: "A-PRIVATE" }));
    expect(created.status).toBe(201);
    const id = created.body.data.id;

    const update = await api()
      .put(`/api/permits/${id}`)
      .set("Cookie", b.cookie)
      .send({ ...validPermit(refs, { permitNumber: "B-STEAL" }), version: 1 });
    expect(update.status).toBe(404);
    expect(update.body.error.code).toBe("NOT_FOUND");

    const del = await api().delete(`/api/permits/${id}`).set("Cookie", b.cookie);
    expect(del.status).toBe(404);
    expect(del.body.error.code).toBe("NOT_FOUND");

    const after = await query<{ permit_number: string; version: number; deleted_at: string | null }>(
      "SELECT permit_number, version, deleted_at FROM disbursement_permits WHERE id = $1",
      [id],
    );
    expect(after.rows[0]!.permit_number).toBe("A-PRIVATE");
    expect(after.rows[0]!.version).toBe(1);
    expect(after.rows[0]!.deleted_at).toBeNull();
  });

  it("excludes other owners' data from audit, reports, excel export and import history", async () => {
    const a = await seedUserAndLogin("audit_a");
    const b = await seedUserAndLogin("audit_b");
    const refs = await seedReferenceData(a.cookie);

    const created = await api().post("/api/permits").set("Cookie", a.cookie).send(validPermit(refs, { permitNumber: "A-REPORT" }));
    expect(created.status).toBe(201);
    const aPermitId = created.body.data.id;

    await query(
      `INSERT INTO import_operations (operation_id, user_id, source, status) VALUES ($1, $2, 'excel', 'committed')`,
      [crypto.randomUUID(), a.user.id],
    );

    const permitAudit = await api().get(`/api/permits/${aPermitId}/audit`).set("Cookie", b.cookie);
    expect(permitAudit.status).toBe(404);

    const auditLogs = await api().get("/api/audit-logs").set("Cookie", b.cookie);
    expect(auditLogs.status).toBe(200);
    // B may see their own login/device audit events, but none of A's permit events.
    expect(auditLogs.body.data.some((r: any) => r.entity_id === aPermitId)).toBe(false);
    expect(auditLogs.body.data.some((r: any) => r.user_id === a.user.id)).toBe(false);
    expect(auditLogs.body.data.some((r: any) => r.action === "permit.created")).toBe(false);

    const reports = await api().get(`/api/reports/permits?creatorId=${a.user.id}`).set("Cookie", b.cookie);
    expect(reports.status).toBe(200);
    expect(reports.body.data.totalPermits).toBe(0);
    expect(reports.body.data.byProject).toEqual([]);

    const history = await api().get("/api/excel/import/history").set("Cookie", b.cookie);
    expect(history.status).toBe(200);
    expect(history.body.total).toBe(0);
    expect(history.body.data).toEqual([]);

    const exportBuffer = await downloadWorkbook("/api/excel/export/permits", b.cookie);
    expect(await exportedRowCount(exportBuffer)).toBe(1); // header only

    // The owner still sees all of their own records.
    const ownerAudit = await api().get(`/api/permits/${aPermitId}/audit`).set("Cookie", a.cookie);
    expect(ownerAudit.body.data.map((r: any) => r.action)).toContain("permit.created");
    const ownerHistory = await api().get("/api/excel/import/history").set("Cookie", a.cookie);
    expect(ownerHistory.body.total).toBe(1);
    const ownerExport = await downloadWorkbook("/api/excel/export/permits", a.cookie);
    expect(await exportedRowCount(ownerExport)).toBeGreaterThan(1);
  });

  it("rejects cross-origin cookie mutations while allowing bearer and same-origin mutations", async () => {
    const { cookie, token } = await seedUserAndLogin("csrf_user");
    const refs = await seedReferenceData(cookie);
    const payload = validPermit(refs, { permitNumber: "CSRF-1" });

    const crossOrigin = await api()
      .post("/api/permits")
      .set("Cookie", cookie)
      .set("Origin", "https://evil.example")
      .send(payload);
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.error.code).toBe("CSRF_FORBIDDEN");

    const crossSiteFetch = await api()
      .post("/api/permits")
      .set("Cookie", cookie)
      .set("Sec-Fetch-Site", "cross-site")
      .send(payload);
    expect(crossSiteFetch.status).toBe(403);

    const bearer = await api()
      .post("/api/permits")
      .set("Authorization", `Bearer ${token}`)
      .send(payload);
    expect(bearer.status).toBe(201);

    const sameOriginFetch = await api()
      .post("/api/permits")
      .set("Cookie", cookie)
      .set("Sec-Fetch-Site", "same-origin")
      .send(payload);
    expect(sameOriginFetch.status).toBe(201);

    const allowedCorsOrigin = await api()
      .post("/api/permits")
      .set("Cookie", cookie)
      .set("Origin", "http://localhost:3000")
      .set("Sec-Fetch-Site", "same-site")
      .send(payload);
    expect(allowedCorsOrigin.status).toBe(201);

    const count = await query<{ count: number }>("SELECT COUNT(*)::int AS count FROM disbursement_permits");
    expect(count.rows[0]!.count).toBe(3);
  });
});
