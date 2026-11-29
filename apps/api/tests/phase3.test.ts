import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";
import { hashPassword } from "../src/services/password";
import { createUser } from "../src/repositories/user.repository";
import { query } from "@disbursement/database";

async function seedUserAndLogin(username = "user1", password = "StrongPass123!") {
  const passwordHash = await hashPassword(password);
  const user = await createUser({ username, passwordHash, displayName: username, status: "active" });
  const login = await api().post("/api/auth/login").send({ username, password });
  const cookie = login.headers["set-cookie"];
  return { user, cookie };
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

function validPermit(refs: any, overrides: any = {}) {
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

describe("Phase 3 - reference data", () => {
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); });
  afterAll(async () => { await disconnectDb(); });

  it("enforces authentication on reference data endpoints", async () => {
    const res = await api().get("/api/reference-data/projects");
    expect(res.status).toBe(401);
  });

  it("validates reference data input", async () => {
    const { cookie } = await seedUserAndLogin();
    const res = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("creates, lists, updates, and soft-deletes reference data", async () => {
    const { cookie } = await seedUserAndLogin();
    const created = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع 1" });
    expect(created.status).toBe(201);
    expect(created.body.data.name).toBe("مشروع 1");

    const list = await api().get("/api/reference-data/projects").set("Cookie", cookie);
    expect(list.status).toBe(200);
    expect(list.body.data.some((r: any) => r.id === created.body.data.id)).toBe(true);

    const updated = await api().put(`/api/reference-data/projects/${created.body.data.id}`).set("Cookie", cookie).send({ name: "مشروع 1 معدل" });
    expect(updated.status).toBe(200);
    expect(updated.body.data.name).toBe("مشروع 1 معدل");

    const deleted = await api().delete(`/api/reference-data/projects/${created.body.data.id}`).set("Cookie", cookie);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data.deleted_at).toBeTruthy();

    const listAfter = await api().get("/api/reference-data/projects").set("Cookie", cookie);
    expect(listAfter.body.data.some((r: any) => r.id === created.body.data.id)).toBe(false);
  });
});

describe("Phase 3 - permits", () => {
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); });
  afterAll(async () => { await disconnectDb(); });

  it("enforces authentication on permit endpoints", async () => {
    const res = await api().get("/api/permits");
    expect(res.status).toBe(401);
    const res2 = await api().post("/api/permits").send({});
    expect(res2.status).toBe(401);
  });

  it("creates a permit with multiple items atomically", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const res = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs));
    expect(res.status).toBe(201);
    expect(res.body.data.permit_number).toBe("P-001");
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.version).toBe(1);
    expect(res.body.data.creator_display_name).toBe("user1");

    const dbItems = await query("SELECT COUNT(*)::int AS count FROM disbursement_items WHERE permit_id = $1", [res.body.data.id]);
    expect(dbItems.rows[0].count).toBe(2);
  });

  it("rolls back permit creation atomically on failure", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const payload = validPermit(refs, {
      items: [
        { itemName: "صنف 1", quantity: 1, unitId: refs.unit.id },
        { itemName: "صنف 2", quantity: 1, unitId: "00000000-0000-4000-8000-000000000099" }, // invalid FK
      ],
    });
    const res = await api().post("/api/permits").set("Cookie", cookie).send(payload);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_REFERENCE");

    const permits = await query("SELECT COUNT(*)::int AS count FROM disbursement_permits");
    const items = await query("SELECT COUNT(*)::int AS count FROM disbursement_items");
    expect(permits.rows[0].count).toBe(0);
    expect(items.rows[0].count).toBe(0);
  });

  it("accepts duplicate paper permit numbers", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const first = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs, { permitNumber: "DUP-1" }));
    const second = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs, { permitNumber: "DUP-1" }));
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.data.id).not.toBe(second.body.data.id);
  });

  it("lists and filters permits", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const project2 = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع باء" });
    await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs, { permitNumber: "A-1", permitDate: "2026-11-01" }));
    await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs, { permitNumber: "B-2", permitDate: "2026-11-02", projectId: project2.body.data.id }));

    const all = await api().get("/api/permits").set("Cookie", cookie);
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);

    const byNumber = await api().get("/api/permits?permitNumber=A-1").set("Cookie", cookie);
    expect(byNumber.body.total).toBe(1);
    expect(byNumber.body.data[0].permit_number).toBe("A-1");

    const byProject = await api().get(`/api/permits?projectId=${project2.body.data.id}`).set("Cookie", cookie);
    expect(byProject.body.total).toBe(1);
    expect(byProject.body.data[0].project_name).toBe("مشروع باء");
  });

  it("edits permit atomically and preserves creator/created_at", async () => {
    const { cookie, user } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const created = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs));
    expect(created.status).toBe(201);

    const before = created.body.data;
    const updated = await api().put(`/api/permits/${before.id}`).set("Cookie", cookie).send({
      permitNumber: "P-001-EDIT",
      permitDate: "2026-11-03",
      projectId: refs.project.id,
      sectorId: refs.sector.id,
      requestingEntityId: refs.entity.id,
      notes: "تعديل",
      version: before.version,
      items: [{ itemName: "صنف معدل", quantity: 5, unitId: refs.unit.id, notes: null }],
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data.permit_number).toBe("P-001-EDIT");
    expect(updated.body.data.items).toHaveLength(1);
    expect(updated.body.data.version).toBe(2);
    expect(updated.body.data.created_by_user_id).toBe(user.id);
    expect(updated.body.data.created_at).toBe(before.created_at);
    expect(updated.body.data.updated_by_user_id).toBe(user.id);
  });

  it("returns clear conflict on stale version", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const created = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs));
    const id = created.body.data.id;

    const first = await api().put(`/api/permits/${id}`).set("Cookie", cookie).send({
      ...validPermit(refs, { permitNumber: "V2" }),
      version: 1,
    });
    expect(first.status).toBe(200);

    const stale = await api().put(`/api/permits/${id}`).set("Cookie", cookie).send({
      ...validPermit(refs, { permitNumber: "STALE" }),
      version: 1,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("VERSION_CONFLICT");
    expect(stale.body.error.details.current.version).toBe(2);
  });

  it("soft deletes permit and hides it from normal listing", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const created = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs));
    const id = created.body.data.id;

    const del = await api().delete(`/api/permits/${id}`).set("Cookie", cookie);
    expect(del.status).toBe(200);
    expect(del.body.data.deleted_at).toBeTruthy();

    const get = await api().get(`/api/permits/${id}`).set("Cookie", cookie);
    expect(get.status).toBe(404);

    const list = await api().get("/api/permits").set("Cookie", cookie);
    expect(list.body.total).toBe(0);

    const db = await query("SELECT deleted_at FROM disbursement_permits WHERE id = $1", [id]);
    expect(db.rows[0].deleted_at).not.toBeNull();
  });

  it("writes audit records for create, update, delete", async () => {
    const { cookie } = await seedUserAndLogin();
    const refs = await seedReferenceData(cookie);
    const created = await api().post("/api/permits").set("Cookie", cookie).send(validPermit(refs));
    const id = created.body.data.id;
    await api().put(`/api/permits/${id}`).set("Cookie", cookie).send({ ...validPermit(refs, { permitNumber: "P-EDIT" }), version: 1 });
    await api().delete(`/api/permits/${id}`).set("Cookie", cookie);

    const audit = await api().get(`/api/permits/${id}/audit`).set("Cookie", cookie);
    expect(audit.status).toBe(200);
    const actions = audit.body.data.map((r: any) => r.action);
    expect(actions).toContain("permit.created");
    expect(actions).toContain("permit.updated");
    expect(actions).toContain("permit.deleted");

    const updatedEntry = audit.body.data.find((r: any) => r.action === "permit.updated");
    expect(updatedEntry.metadata.before).toBeTruthy();
    expect(updatedEntry.metadata.after).toBeTruthy();
  });
});