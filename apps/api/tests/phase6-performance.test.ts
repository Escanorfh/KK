import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import crypto from "node:crypto";
import { getPool } from "@disbursement/database";
import { api } from "./helpers/app";
import { migrateTestDb, resetDb, disconnectDb } from "./helpers/db";
import { hashPassword } from "../src/services/password";
import { createUser } from "../src/repositories/user.repository";

const DATASET_SIZE = 1000;
const PAGE_SIZE = 50;

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[idx];
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = process.hrtime.bigint();
  const value = await fn();
  return { value, ms: Number(process.hrtime.bigint() - start) / 1_000_000 };
}

describe("Phase 6 - bounded local performance and concurrency", () => {
  let token = "";
  let deviceId = "";
  let refs: { projectId: string; sectorId: string; entityId: string; unitId: string };

  beforeAll(async () => {
    await migrateTestDb();
  });

  beforeEach(async () => {
    await resetDb();
    const username = `perf_${crypto.randomUUID().slice(0, 8)}`;
    const passwordHash = await hashPassword("StrongPass123!");
    const user = await createUser({ username, passwordHash, displayName: username, status: "active" });
    const login = await api().post("/api/auth/login").send({ username, password: "StrongPass123!" });
    expect(login.status).toBe(200);
    token = login.body.token as string;

    const registered = await api()
      .post("/api/devices/register")
      .set("Authorization", `Bearer ${token}`)
      .send({ deviceUuid: crypto.randomUUID(), deviceName: "Perf Device", platform: "win32", appVersion: "0.1.0" });
    expect(registered.status).toBe(200);
    deviceId = registered.body.device.deviceUuid as string;

    const pool = getPool();
    const project = await pool.query<{ id: string }>(
      "INSERT INTO projects (name, created_by_user_id, updated_by_user_id) VALUES ('Perf Project', $1, $1) RETURNING id",
      [user.id],
    );
    const sector = await pool.query<{ id: string }>(
      "INSERT INTO sectors (name, created_by_user_id, updated_by_user_id) VALUES ('Perf Sector', $1, $1) RETURNING id",
      [user.id],
    );
    const entity = await pool.query<{ id: string }>(
      "INSERT INTO requesting_entities (name, created_by_user_id, updated_by_user_id) VALUES ('Perf Entity', $1, $1) RETURNING id",
      [user.id],
    );
    const unit = await pool.query<{ id: string }>(
      "INSERT INTO units (name, created_by_user_id, updated_by_user_id) VALUES ('Perf Unit', $1, $1) RETURNING id",
      [user.id],
    );
    refs = {
      projectId: project.rows[0].id,
      sectorId: sector.rows[0].id,
      entityId: entity.rows[0].id,
      unitId: unit.rows[0].id,
    };

    await pool.query(
      `INSERT INTO disbursement_permits
         (permit_number, permit_date, project_id, sector_id, requesting_entity_id, notes, created_by_user_id, updated_by_user_id)
       SELECT 'PERF-' || lpad(i::text, 5, '0'), DATE '2026-01-01' + (i % 28), $2, $3, $4, 'performance fixture', $1, $1
       FROM generate_series(1, $5) i`,
      [user.id, refs.projectId, refs.sectorId, refs.entityId, DATASET_SIZE],
    );
    await pool.query(
      `INSERT INTO disbursement_items (permit_id, line_number, item_name, quantity, unit_id)
       SELECT p.id, 1, 'Perf Item', 1, $2 FROM disbursement_permits p WHERE p.created_by_user_id = $1`,
      [user.id, refs.unitId],
    );
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("measures bounded permit list, report, export and pull with 1000 permits", async () => {
    const samples: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const { value, ms } = await timed(() =>
        api()
          .get(`/api/permits?limit=${PAGE_SIZE}&offset=0&permitNumber=PERF-`)
          .set("Authorization", `Bearer ${token}`),
      );
      expect(value.status).toBe(200);
      expect(value.body.data.length).toBeLessThanOrEqual(PAGE_SIZE);
      expect(value.body.total).toBeGreaterThanOrEqual(DATASET_SIZE);
      samples.push(ms);
    }

    const report = await timed(() => api().get("/api/reports/permits").set("Authorization", `Bearer ${token}`));
    expect(report.value.status).toBe(200);

    const exportRes = await timed(() => api().get("/api/excel/export/permits").set("Authorization", `Bearer ${token}`));
    expect(exportRes.value.status).toBe(200);

    const pull = await timed(() =>
      api().get(`/api/sync/pull?cursor=0&limit=100&deviceId=${deviceId}`).set("Authorization", `Bearer ${token}`),
    );
    expect(pull.value.status).toBe(200);
    expect(pull.value.body.data.permits.length).toBeLessThanOrEqual(100);

    console.log(
      JSON.stringify({
        dataset: { permits: DATASET_SIZE, items: DATASET_SIZE },
        permitListMs: { samples, p50: percentile(samples, 0.5), p95: percentile(samples, 0.95) },
        reportMs: report.ms,
        exportMs: exportRes.ms,
        pullMs: pull.ms,
        environment: { node: process.version, database: "isolated local PostgreSQL" },
      }),
    );
  }, 60000);

  it("handles eight simultaneous permit creates without lost writes", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        api()
          .post("/api/permits")
          .set("Authorization", `Bearer ${token}`)
          .send({
            permitNumber: `CONC-${i}`,
            permitDate: "2026-02-01",
            projectId: refs.projectId,
            sectorId: refs.sectorId,
            requestingEntityId: refs.entityId,
            notes: null,
            items: [{ itemName: "Concurrent Item", quantity: 1, unitId: refs.unitId, unitText: null, notes: null }],
          }),
      ),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);

    const list = await api()
      .get("/api/permits?limit=1&offset=0")
      .set("Authorization", `Bearer ${token}`);
    expect(list.body.total).toBe(DATASET_SIZE + 8);
  }, 60000);
});
