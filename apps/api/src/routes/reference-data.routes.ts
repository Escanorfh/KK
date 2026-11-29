import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { referenceDataCreateSchema, referenceDataUpdateSchema } from "@disbursement/validation";
import {
  listReferenceData,
  getReferenceDataById,
  createReferenceData,
  updateReferenceData,
  softDeleteReferenceData,
  type ReferenceTable,
} from "../repositories/reference-data.repository";
import { writeAuditLog } from "../repositories/audit.repository";

export const referenceDataRouter = Router();

const TABLE_MAP: Record<string, ReferenceTable> = {
  projects: "projects",
  sectors: "sectors",
  "requesting-entities": "requesting_entities",
  units: "units",
};

function resolveTable(param: string): ReferenceTable | null {
  return TABLE_MAP[param] ?? null;
}

referenceDataRouter.use("/api/reference-data", requireAuth);

referenceDataRouter.get("/api/reference-data/:type", async (req, res, next) => {
  try {
    const table = resolveTable(req.params.type);
    if (!table) return res.status(404).json({ error: { code: "NOT_FOUND", message: "نوع البيانات المرجعية غير معروف" } });
    const includeInactive = req.query.includeInactive === "true";
    const rows = await listReferenceData(table, { includeInactive });
    res.json({ data: rows });
  } catch (err) { next(err); }
});

referenceDataRouter.post("/api/reference-data/:type", async (req, res, next) => {
  try {
    const table = resolveTable(req.params.type);
    if (!table) return res.status(404).json({ error: { code: "NOT_FOUND", message: "نوع البيانات المرجعية غير معروف" } });
    const parsed = referenceDataCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "بيانات غير صالحة", details: parsed.error.flatten() } });
    }
    const auth = req.auth!;
    const row = await createReferenceData(table, { ...parsed.data, userId: auth.user.id });
    await writeAuditLog({
      userId: auth.user.id,
      deviceId: auth.device?.id ?? null,
      action: "reference_data.created",
      entityType: table,
      entityId: row.id,
      metadata: { after: { name: row.name, isActive: row.is_active } },
    }).catch(() => undefined);
    res.status(201).json({ data: row });
  } catch (err) { next(err); }
});

referenceDataRouter.put("/api/reference-data/:type/:id", async (req, res, next) => {
  try {
    const table = resolveTable(req.params.type);
    if (!table) return res.status(404).json({ error: { code: "NOT_FOUND", message: "نوع البيانات المرجعية غير معروف" } });
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرّف غير صالح" } });
    const parsed = referenceDataUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "بيانات غير صالحة", details: parsed.error.flatten() } });
    }
    const auth = req.auth!;
    const before = await getReferenceDataById(table, id.data);
    if (!before) return res.status(404).json({ error: { code: "NOT_FOUND", message: "السجل غير موجود" } });
    const row = await updateReferenceData(table, id.data, { ...parsed.data, userId: auth.user.id });
    if (!row) return res.status(404).json({ error: { code: "NOT_FOUND", message: "السجل غير موجود" } });
    await writeAuditLog({
      userId: auth.user.id,
      deviceId: auth.device?.id ?? null,
      action: "reference_data.updated",
      entityType: table,
      entityId: row.id,
      metadata: { before: { name: before.name, isActive: before.is_active }, after: { name: row.name, isActive: row.is_active } },
    }).catch(() => undefined);
    res.json({ data: row });
  } catch (err) { next(err); }
});

referenceDataRouter.delete("/api/reference-data/:type/:id", async (req, res, next) => {
  try {
    const table = resolveTable(req.params.type);
    if (!table) return res.status(404).json({ error: { code: "NOT_FOUND", message: "نوع البيانات المرجعية غير معروف" } });
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرّف غير صالح" } });
    const auth = req.auth!;
    const before = await getReferenceDataById(table, id.data);
    if (!before) return res.status(404).json({ error: { code: "NOT_FOUND", message: "السجل غير موجود" } });
    const row = await softDeleteReferenceData(table, id.data, auth.user.id);
    if (!row) return res.status(404).json({ error: { code: "NOT_FOUND", message: "السجل غير موجود" } });
    await writeAuditLog({
      userId: auth.user.id,
      deviceId: auth.device?.id ?? null,
      action: "reference_data.deleted",
      entityType: table,
      entityId: row.id,
      metadata: { before: { name: before.name, isActive: before.is_active } },
    }).catch(() => undefined);
    res.json({ data: row });
  } catch (err) { next(err); }
});