import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";
import { hashPassword } from "../src/services/password";
import { createUser } from "../src/repositories/user.repository";

async function seedUserAndLogin(username = "syncuser", password = "StrongPass123!") {
  const passwordHash = await hashPassword(password);
  const user = await createUser({ username, passwordHash, displayName: username, status: "active" });
  const login = await api().post("/api/auth/login").send({ username, password });
  const cookie = login.headers["set-cookie"];
  return { user, cookie, token: login.body.token as string };
}

async function registerDevice(cookie: string[], deviceUuid = crypto.randomUUID()) {
  const res = await api().post("/api/devices/register").set("Cookie", cookie).send({
    deviceUuid,
    deviceName: "Test Device",
    platform: "win32",
    appVersion: "0.1.0",
  });
  expect(res.status).toBe(200);
  return { deviceUuid, device: res.body.device };
}

async function seedRefs(cookie: string[]) {
  const project = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع مزامنة" });
  const sector = await api().post("/api/reference-data/sectors").set("Cookie", cookie).send({ name: "قطاع مزامنة" });
  const entity = await api().post("/api/reference-data/requesting-entities").set("Cookie", cookie).send({ name: "جهة مزامنة" });
  const unit = await api().post("/api/reference-data/units").set("Cookie", cookie).send({ name: "قطعة" });
  return { project: project.body.data, sector: sector.body.data, entity: entity.body.data, unit: unit.body.data };
}

function makeCreateOp(refs: any, overrides: any = {}) {
  const entityId = overrides.entityId ?? crypto.randomUUID();
  const opId = overrides.operationId ?? crypto.randomUUID();
  const idempotencyKey = overrides.idempotencyKey ?? crypto.randomUUID();
  return {
    operationId: opId,
    idempotencyKey,
    entityType: "disbursement_permit",
    entityId,
    operationType: "create",
    baseVersion: null,
    payload: {
      permitNumber: overrides.permitNumber ?? "SYNC-P-1",
      permitDate: overrides.permitDate ?? "2026-11-01",
      projectId: refs.project.id,
      sectorId: refs.sector.id,
      requestingEntityId: refs.entity.id,
      notes: overrides.notes ?? null,
      items: overrides.items ?? [{ itemName: "صنف 1", quantity: 1, unitId: refs.unit.id, unitText: null, notes: null }],
    },
  };
}

describe("Phase 4 - sync API", () => {
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); });
  afterAll(async () => { await disconnectDb(); });

  it("rejects push without auth and validates payload", async () => {
    const noAuth = await api().post("/api/sync/push").send({});
    expect(noAuth.status).toBe(401);

    const { cookie } = await seedUserAndLogin();
    const { deviceUuid } = await registerDevice(cookie);
    const bad = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("applies create operation idempotently and prevents duplicates", async () => {
    const { cookie } = await seedUserAndLogin();
    const { deviceUuid } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const op = makeCreateOp(refs);

    const first = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [op] });
    expect(first.status).toBe(200);
    expect(first.body.results[0].status).toBe("succeeded");
    expect(first.body.results[0].serverVersion).toBe(1);

    const second = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [op] });
    expect(second.status).toBe(200);
    expect(second.body.results[0].status).toBe("succeeded");
    expect(second.body.results[0].entityId).toBe(op.entityId);

    const list = await api().get("/api/permits").set("Cookie", cookie);
    expect(list.body.total).toBe(1);
  });

  it("handles concurrent duplicate requests safely", async () => {
    const { cookie } = await seedUserAndLogin();
    const { deviceUuid } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const op = makeCreateOp(refs);

    const [a, b] = await Promise.all([
      api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [op] }),
      api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [op] }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.results[0].status).toBe("succeeded");
    expect(b.body.results[0].status).toBe("succeeded");

    const list = await api().get("/api/permits").set("Cookie", cookie);
    expect(list.body.total).toBe(1);
  });

  it("syncs update and soft-delete with version conflict detection", async () => {
    const { cookie } = await seedUserAndLogin();
    const { deviceUuid } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const createOp = makeCreateOp(refs);
    const created = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [createOp] });
    expect(created.body.results[0].status).toBe("succeeded");

    const updateOp = {
      operationId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), entityType: "disbursement_permit", entityId: createOp.entityId,
      operationType: "update", baseVersion: 1,
      payload: { ...createOp.payload, permitNumber: "SYNC-P-1-EDIT", notes: "تعديل", items: [{ itemName: "صنف معدل", quantity: 2, unitId: refs.unit.id, unitText: null, notes: null }] },
    };
    const upd = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [updateOp] });
    expect(upd.body.results[0].status).toBe("succeeded");
    expect(upd.body.results[0].serverVersion).toBe(2);

    const staleUpdate = {
      operationId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), entityType: "disbursement_permit", entityId: createOp.entityId,
      operationType: "update", baseVersion: 1, payload: { ...createOp.payload, notes: "stale" },
    };
    const conflict = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [staleUpdate] });
    expect(conflict.body.results[0].status).toBe("conflict");
    expect(conflict.body.results[0].code).toBe("VERSION_CONFLICT");

    const deleteOp = {
      operationId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), entityType: "disbursement_permit", entityId: createOp.entityId,
      operationType: "delete", baseVersion: 2, payload: { baseVersion: 2 },
    };
    const del = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [deleteOp] });
    expect(del.body.results[0].status).toBe("succeeded");
    const list = await api().get("/api/permits").set("Cookie", cookie);
    expect(list.body.total).toBe(0);
  });

  it("returns partial batch results and pull cursor advances", async () => {
    const { cookie } = await seedUserAndLogin();
    const { deviceUuid } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const good = makeCreateOp(refs, { permitNumber: "B1" });
    const bad = {
      operationId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), entityType: "disbursement_permit", entityId: crypto.randomUUID(),
      operationType: "create", baseVersion: null,
      payload: { permitNumber: "B2", permitDate: "2026-11-01", projectId: "00000000-0000-4000-8000-000000000099", sectorId: null, requestingEntityId: refs.entity.id, notes: null, items: [{ itemName: "x", quantity: 1, unitId: refs.unit.id, unitText: null, notes: null }] },
    };
    const res = await api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations: [good, bad] });
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0].status).toBe("succeeded");
    expect(res.body.results[1].status).toBe("failed");

    const pull1 = await api().get(`/api/sync/pull?cursor=0&limit=100&deviceId=${deviceUuid}`).set("Cookie", cookie);
    expect(pull1.status).toBe(200);
    expect(pull1.body.data.nextCursor).toBeGreaterThan(0);
    expect(pull1.body.data.permits.length).toBeGreaterThan(0);

    // advance cursor - should not return same already-seen permit changes unless new ones exist
    const pull2 = await api().get(`/api/sync/pull?cursor=${pull1.body.data.nextCursor}&limit=100&deviceId=${deviceUuid}`).set("Cookie", cookie);
    expect(pull2.status).toBe(200);
    const ids2 = pull2.body.data.permits.map((p: any) => p.id);
    expect(ids2).not.toContain(good.entityId);
  });
});