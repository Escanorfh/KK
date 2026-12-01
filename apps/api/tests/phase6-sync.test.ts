import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import { query } from "@disbursement/database";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";
import { hashPassword } from "../src/services/password";
import { createUser } from "../src/repositories/user.repository";

type Cookie = string[];

async function seedUserAndLogin(username = "phase6_user", password = "StrongPass123!") {
  const passwordHash = await hashPassword(password);
  const user = await createUser({ username, passwordHash, displayName: username, status: "active" });
  const login = await api().post("/api/auth/login").send({ username, password });
  return { user, cookie: login.headers["set-cookie"] as Cookie };
}

async function registerDevice(cookie: Cookie, deviceUuid = crypto.randomUUID()) {
  const res = await api().post("/api/devices/register").set("Cookie", cookie).send({
    deviceUuid,
    deviceName: "Sync Test Device",
    platform: "win32",
    appVersion: "0.1.0",
  });
  expect(res.status).toBe(200);
  return { deviceUuid, device: res.body.device as { id: string } };
}

async function seedRefs(cookie: Cookie) {
  const project = await api().post("/api/reference-data/projects").set("Cookie", cookie).send({ name: "مشروع مزامنة ٦" });
  const sector = await api().post("/api/reference-data/sectors").set("Cookie", cookie).send({ name: "قطاع مزامنة ٦" });
  const entity = await api().post("/api/reference-data/requesting-entities").set("Cookie", cookie).send({ name: "جهة مزامنة ٦" });
  const unit = await api().post("/api/reference-data/units").set("Cookie", cookie).send({ name: "قطعة" });
  expect([200, 201]).toContain(project.status);
  expect([200, 201]).toContain(sector.status);
  expect([200, 201]).toContain(entity.status);
  expect([200, 201]).toContain(unit.status);
  return { project: project.body.data, sector: sector.body.data, entity: entity.body.data, unit: unit.body.data };
}

type Refs = Awaited<ReturnType<typeof seedRefs>>;

function item(refs: Refs, name = "صنف ١", quantity = 1) {
  return { itemName: name, quantity, unitId: refs.unit.id, unitText: null, notes: null };
}

function makeCreateOp(refs: Refs, overrides: Record<string, any> = {}) {
  return {
    operationId: overrides.operationId ?? crypto.randomUUID(),
    idempotencyKey: overrides.idempotencyKey ?? crypto.randomUUID(),
    entityType: "disbursement_permit",
    entityId: overrides.entityId ?? crypto.randomUUID(),
    operationType: "create",
    baseVersion: null,
    payload: {
      permitNumber: overrides.permitNumber ?? "SYNC6-1",
      permitDate: overrides.permitDate ?? "2026-11-01",
      projectId: refs.project.id,
      sectorId: refs.sector.id,
      requestingEntityId: refs.entity.id,
      notes: overrides.notes ?? null,
      items: overrides.items ?? [item(refs)],
    },
  };
}

function makeUpdateOp(createOp: ReturnType<typeof makeCreateOp>, refs: Refs, overrides: Record<string, any> = {}) {
  return {
    operationId: overrides.operationId ?? crypto.randomUUID(),
    idempotencyKey: overrides.idempotencyKey ?? crypto.randomUUID(),
    entityType: "disbursement_permit",
    entityId: createOp.entityId,
    operationType: "update",
    baseVersion: overrides.baseVersion ?? 1,
    payload: {
      permitNumber: overrides.permitNumber ?? "SYNC6-UPDATED",
      permitDate: "2026-11-02",
      projectId: refs.project.id,
      sectorId: refs.sector.id,
      requestingEntityId: refs.entity.id,
      notes: overrides.notes ?? "تعديل متزامن",
      items: overrides.items ?? [item(refs, "صنف معدل", 2)],
    },
  };
}

function push(cookie: Cookie, deviceUuid: string, operations: unknown[]) {
  return api().post("/api/sync/push").set("Cookie", cookie).send({ deviceId: deviceUuid, operations });
}

function pull(cookie: Cookie, deviceUuid: string, queryString = "cursor=0&limit=200") {
  return api().get(`/api/sync/pull?deviceId=${deviceUuid}&${queryString}`).set("Cookie", cookie);
}

async function count(sql: string, params: unknown[] = []) {
  const res = await query<{ count: number }>(sql, params);
  return res.rows[0]?.count ?? 0;
}

describe("Phase 6 - sync correctness regressions", () => {
  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => { await resetDb(); });
  afterAll(async () => { await disconnectDb(); });

  it("concurrent duplicate creates leave one succeeded claim, one permit and one audit entry", async () => {
    const { user, cookie } = await seedUserAndLogin();
    const { deviceUuid, device } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const op = makeCreateOp(refs, { permitNumber: "P6-CREATE" });

    const [a, b] = await Promise.all([
      push(cookie, deviceUuid, [op]),
      push(cookie, deviceUuid, [op]),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.results[0].status).toBe("succeeded");
    expect(b.body.results[0].status).toBe("succeeded");
    expect(b.body.results[0].entityId).toBe(op.entityId);

    const idem = await query<{ status: string; result_status: string }>(
      `SELECT status, result->>'status' AS result_status FROM sync_idempotency_records
       WHERE user_id=$1 AND device_id=$2 AND idempotency_key=$3`,
      [user.id, device.id, op.idempotencyKey],
    );
    expect(idem.rows).toHaveLength(1);
    expect(idem.rows[0]!.status).toBe("succeeded");
    expect(idem.rows[0]!.result_status).toBe("succeeded");

    expect(await count("SELECT COUNT(*)::int AS count FROM disbursement_permits WHERE id=$1", [op.entityId])).toBe(1);
    expect(await count("SELECT COUNT(*)::int AS count FROM disbursement_items WHERE permit_id=$1", [op.entityId])).toBe(1);
    expect(await count("SELECT COUNT(*)::int AS count FROM audit_logs WHERE entity_id=$1 AND action='permit.created'", [op.entityId])).toBe(1);
  });

  it("concurrent duplicate updates leave one succeeded claim, one version bump and one audit entry", async () => {
    const { user, cookie } = await seedUserAndLogin();
    const { deviceUuid, device } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const createOp = makeCreateOp(refs, { permitNumber: "P6-BEFORE" });
    const created = await push(cookie, deviceUuid, [createOp]);
    expect(created.body.results[0].status).toBe("succeeded");

    const updateOp = makeUpdateOp(createOp, refs, { permitNumber: "P6-AFTER" });
    const [a, b] = await Promise.all([
      push(cookie, deviceUuid, [updateOp]),
      push(cookie, deviceUuid, [updateOp]),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.results[0].status).toBe("succeeded");
    expect(b.body.results[0].status).toBe("succeeded");
    expect(a.body.results[0].serverVersion).toBe(2);
    expect(b.body.results[0].serverVersion).toBe(2);

    const idem = await query<{ status: string }>(
      `SELECT status FROM sync_idempotency_records
       WHERE user_id=$1 AND device_id=$2 AND idempotency_key=$3`,
      [user.id, device.id, updateOp.idempotencyKey],
    );
    expect(idem.rows).toHaveLength(1);
    expect(idem.rows[0]!.status).toBe("succeeded");

    const permit = await query<{ permit_number: string; version: number }>(
      "SELECT permit_number, version FROM disbursement_permits WHERE id=$1",
      [createOp.entityId],
    );
    expect(permit.rows).toHaveLength(1);
    expect(permit.rows[0]!.permit_number).toBe("P6-AFTER");
    expect(permit.rows[0]!.version).toBe(2);
    expect(await count("SELECT COUNT(*)::int AS count FROM audit_logs WHERE entity_id=$1 AND action='permit.updated'", [createOp.entityId])).toBe(1);
  });

  it("rejects a second idempotency key for the same entity id without overwriting it", async () => {
    const { cookie } = await seedUserAndLogin();
    const { deviceUuid } = await registerDevice(cookie);
    const refs = await seedRefs(cookie);
    const firstOp = makeCreateOp(refs, { permitNumber: "P6-ORIGINAL", notes: "أصلي" });
    const first = await push(cookie, deviceUuid, [firstOp]);
    expect(first.body.results[0].status).toBe("succeeded");

    const secondOp = makeCreateOp(refs, {
      entityId: firstOp.entityId,
      permitNumber: "P6-OVERWRITE",
      notes: "محاولة استبدال",
      items: [item(refs, "صنف مزيف", 99)],
    });
    const second = await push(cookie, deviceUuid, [secondOp]);
    expect(second.status).toBe(200);
    const result = second.body.results[0];
    expect(["conflict", "failed"]).toContain(result.status);
    expect(result.code).toBe("ENTITY_EXISTS");
    expect(result.serverVersion).toBe(1);

    const permit = await query<{ permit_number: string; notes: string | null; version: number }>(
      "SELECT permit_number, notes, version FROM disbursement_permits WHERE id=$1",
      [firstOp.entityId],
    );
    expect(permit.rows).toHaveLength(1);
    expect(permit.rows[0]!.permit_number).toBe("P6-ORIGINAL");
    expect(permit.rows[0]!.notes).toBe("أصلي");
    expect(permit.rows[0]!.version).toBe(1);
    expect(await count("SELECT COUNT(*)::int AS count FROM disbursement_items WHERE permit_id=$1 AND item_name='صنف مزيف'", [firstOp.entityId])).toBe(0);
    expect(await count("SELECT COUNT(*)::int AS count FROM audit_logs WHERE entity_id=$1 AND action='permit.created'", [firstOp.entityId])).toBe(1);
    expect(await count("SELECT COUNT(*)::int AS count FROM sync_idempotency_records WHERE idempotency_key=$1 AND status='conflict'", [secondOp.idempotencyKey])).toBe(1);
  });

  it("does not expose another user's permits or reference data in pull", async () => {
    const a = await seedUserAndLogin("phase6_user_a");
    const b = await seedUserAndLogin("phase6_user_b");
    const devA = await registerDevice(a.cookie);
    const devB = await registerDevice(b.cookie);
    const refsB = await seedRefs(b.cookie);
    const refsA = await seedRefs(a.cookie);

    const opA = makeCreateOp(refsA, { permitNumber: "A-PRIVATE" });
    const pushedA = await push(a.cookie, devA.deviceUuid, [opA]);
    expect(pushedA.body.results[0].status).toBe("succeeded");

    const before = await pull(b.cookie, devB.deviceUuid);
    expect(before.status).toBe(200);
    const leakedIdsBefore = [
      ...before.body.data.permits.map((p: any) => p.id),
      ...Object.values(before.body.data.referenceData as Record<string, any[]>).flatMap((rows) => rows.map((r: any) => r.id)),
    ];
    expect(leakedIdsBefore).not.toContain(opA.entityId);
    expect(leakedIdsBefore).not.toContain(refsA.project.id);
    expect(leakedIdsBefore).not.toContain(refsA.sector.id);
    expect(leakedIdsBefore).not.toContain(refsA.entity.id);
    expect(leakedIdsBefore).not.toContain(refsA.unit.id);

    const opB = makeCreateOp(refsB, { permitNumber: "B-OWN" });
    const pushedB = await push(b.cookie, devB.deviceUuid, [opB]);
    expect(pushedB.body.results[0].status).toBe("succeeded");

    const after = await pull(b.cookie, devB.deviceUuid);
    expect(after.status).toBe(200);
    const permitIds = after.body.data.permits.map((p: any) => p.id);
    expect(permitIds).toContain(opB.entityId);
    expect(permitIds).not.toContain(opA.entityId);
    const refIds = Object.values(after.body.data.referenceData as Record<string, any[]>).flatMap((rows) => rows.map((r: any) => r.id));
    expect(refIds).not.toContain(refsA.project.id);
    expect(refIds).not.toContain(refsA.unit.id);
    expect(after.body.data.nextCursor).toBeGreaterThanOrEqual(before.body.data.nextCursor);
  });

  it("requires a valid active device owned by the authenticated user on pull", async () => {
    expect((await api().get("/api/sync/pull?cursor=0&limit=10")).status).toBe(401);

    const { cookie } = await seedUserAndLogin();
    const missing = await api().get("/api/sync/pull?cursor=0&limit=10").set("Cookie", cookie);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");

    const invalid = await api().get("/api/sync/pull?cursor=0&limit=10&deviceId=not-a-uuid").set("Cookie", cookie);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const unknown = await api().get(`/api/sync/pull?cursor=0&limit=10&deviceId=${crypto.randomUUID()}`).set("Cookie", cookie);
    expect(unknown.status).toBe(403);
    expect(unknown.body.error.code).toBe("DEVICE_NOT_AUTHORIZED");

    const other = await seedUserAndLogin("phase6_other");
    const foreign = await registerDevice(other.cookie);
    const foreignDevice = await api().get(`/api/sync/pull?cursor=0&limit=10&deviceId=${foreign.deviceUuid}`).set("Cookie", cookie);
    expect(foreignDevice.status).toBe(403);
    expect(foreignDevice.body.error.code).toBe("DEVICE_NOT_AUTHORIZED");

    const own = await registerDevice(cookie);
    await query("UPDATE devices SET status='disabled' WHERE id=$1", [own.device.id]);
    const disabled = await api().get(`/api/sync/pull?cursor=0&limit=10&deviceId=${own.deviceUuid}`).set("Cookie", cookie);
    expect(disabled.status).toBe(403);
    expect(disabled.body.error.code).toBe("DEVICE_NOT_AUTHORIZED");

    const active = await registerDevice(cookie);
    const ok = await pull(cookie, active.deviceUuid, "cursor=0&limit=10");
    expect(ok.status).toBe(200);
  });

  it("does not allow another user to update or delete a permit through sync push", async () => {
    const a = await seedUserAndLogin("phase6_owner");
    const b = await seedUserAndLogin("phase6_intruder");
    const devA = await registerDevice(a.cookie);
    const devB = await registerDevice(b.cookie);
    const refsA = await seedRefs(a.cookie);
    const refsB = await seedRefs(b.cookie);

    const createA = makeCreateOp(refsA, { permitNumber: "PRIVATE-A" });
    const created = await push(a.cookie, devA.deviceUuid, [createA]);
    expect(created.body.results[0].status).toBe("succeeded");

    const foreignUpdate = makeUpdateOp(createA, refsB, { permitNumber: "STOLEN-A" });
    const updateRes = await push(b.cookie, devB.deviceUuid, [foreignUpdate]);
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.results[0].status).toBe("failed");
    expect(updateRes.body.results[0].code).toBe("NOT_FOUND");
    expect(updateRes.body.results[0].serverPermit).toBeUndefined();

    const foreignDelete = {
      operationId: crypto.randomUUID(),
      idempotencyKey: crypto.randomUUID(),
      entityType: "disbursement_permit",
      entityId: createA.entityId,
      operationType: "delete",
      baseVersion: 1,
      payload: { baseVersion: 1 },
    };
    const deleteRes = await push(b.cookie, devB.deviceUuid, [foreignDelete]);
    // Delete is idempotent: a record not owned by the caller yields the same
    // `succeeded` response as a genuinely missing record, so ownership cannot be
    // probed. Crucially, no mutation occurs (asserted below).
    expect(deleteRes.body.results[0].status).toBe("succeeded");

    const permit = await query<{ permit_number: string; version: number; deleted_at: string | null }>(
      "SELECT permit_number, version, deleted_at FROM disbursement_permits WHERE id=$1",
      [createA.entityId],
    );
    expect(permit.rows[0]!.permit_number).toBe("PRIVATE-A");
    expect(permit.rows[0]!.version).toBe(1);
    expect(permit.rows[0]!.deleted_at).toBeNull();
  });
});
