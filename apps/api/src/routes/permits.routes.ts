import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { createPermitSchema, updatePermitSchema } from "@disbursement/validation";
import {
  createPermit,
  listPermits,
  getPermitDetailById,
  updatePermit,
  softDeletePermit,
  getItemBalance,
  getItemBalancesAllCenters,
} from "../repositories/permit.repository";
import { listAuditLogs } from "../repositories/audit.repository";
import { getPermitTextValues } from "../services/permit-text-cache";

export const permitsRouter = Router();
permitsRouter.use("/api/permits", requireAuth);

function isPgFkError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: string }).code === "23503";
}

permitsRouter.post("/api/permits", async (req, res, next) => {
  try {
    const parsed = createPermitSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "بيانات إذن الصرف غير صالحة", details: parsed.error.flatten() } });
    }
    const auth = req.auth!;
    const permit = await createPermit({
      ...parsed.data,
      userId: auth.user.id,
      deviceId: auth.device?.id ?? null,
    });
    res.status(201).json({ data: permit });
  } catch (err) {
    if (isPgFkError(err)) {
      return res.status(400).json({ error: { code: "INVALID_REFERENCE", message: "أحد المراجع المحددة غير موجود" } });
    }
    next(err);
  }
});

permitsRouter.get("/api/permits", async (req, res, next) => {
  try {
    const q = z.object({
      q: z.string().optional(),
      permitNumber: z.string().optional(),
      itemName: z.string().optional(),
      itemCode: z.string().optional(),
      equipmentCode: z.string().optional(),
      projectId: z.string().uuid().optional(),
      projectText: z.string().trim().max(200).optional(),
      sectorId: z.string().uuid().optional(),
      requestingEntityId: z.string().uuid().optional(),
      sectorText: z.string().trim().max(200).optional(),
      requestingEntityText: z.string().trim().max(200).optional(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
      offset: z.coerce.number().int().min(0).optional(),
      includeItems: z.enum(["true", "false"]).optional(),
    }).safeParse(req.query);
    if (!q.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معلمات البحث غير صالحة", details: q.error.flatten() } });
    }
    const { includeItems, ...filters } = q.data;
    const result = await listPermits({ ...filters, includeItems: includeItems === "true" }, req.auth!.user.id);
    res.json({ data: result.rows, total: result.total, limit: q.data.limit ?? 50, offset: q.data.offset ?? 0 });
  } catch (err) { next(err); }
});

permitsRouter.get("/api/permits/text-values", async (req, res, next) => {
  try {
    const values = await getPermitTextValues(req.auth!.user.id);
    res.json({ data: values });
  } catch (err) { next(err); }
});

permitsRouter.get("/api/permits/:id", async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرّف غير صالح" } });
    const permit = await getPermitDetailById(id.data, req.auth!.user.id);
    if (!permit) return res.status(404).json({ error: { code: "NOT_FOUND", message: "إذن الصرف غير موجود" } });
    res.json({ data: permit });
  } catch (err) { next(err); }
});

permitsRouter.put("/api/permits/:id", async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرّف غير صالح" } });
    const parsed = updatePermitSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "بيانات إذن الصرف غير صالحة", details: parsed.error.flatten() } });
    }
    const auth = req.auth!;
    const result = await updatePermit(id.data, { ...parsed.data, userId: auth.user.id, deviceId: auth.device?.id ?? null });
    if (!result.ok) {
      if (result.reason === "not_found") {
        return res.status(404).json({ error: { code: "NOT_FOUND", message: "إذن الصرف غير موجود" } });
      }
      return res.status(409).json({
        error: {
          code: "VERSION_CONFLICT",
          message: "تم تعديل السجل بواسطة عملية أخرى. يرجى تحديث البيانات والمحاولة مرة أخرى.",
          details: { current: result.current ?? null },
        },
      });
    }
    res.json({ data: result.permit });
  } catch (err) {
    if (isPgFkError(err)) {
      return res.status(400).json({ error: { code: "INVALID_REFERENCE", message: "أحد المراجع المحددة غير موجود" } });
    }
    next(err);
  }
});

permitsRouter.delete("/api/permits/:id", async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرّف غير صالح" } });
    const auth = req.auth!;
    const deleted = await softDeletePermit(id.data, auth.user.id, auth.device?.id ?? null);
    if (!deleted) return res.status(404).json({ error: { code: "NOT_FOUND", message: "إذن الصرف غير موجود" } });
    res.json({ data: deleted });
  } catch (err) { next(err); }
});

permitsRouter.get("/api/inventory/balance/:itemCode", async (req, res, next) => {
  try {
    const itemCode = req.params.itemCode;
    const centerCode = (req.query.center as string) ?? "EFMS";
    const balance = await getItemBalance(itemCode, centerCode);
    if (!balance) {
      return res.status(404).json({ error: { code: "NOT_FOUND", message: "الرصيد غير موجود لهذا الصنف في المركز المحدد" } });
    }
    res.json({ data: balance });
  } catch (err) { next(err); }
});

permitsRouter.get("/api/inventory/balance/:itemCode/all", async (req, res, next) => {
  try {
    const itemCode = req.params.itemCode;
    const balances = await getItemBalancesAllCenters(itemCode);
    res.json({ data: balances });
  } catch (err) { next(err); }
});

permitsRouter.get("/api/permits/:id/audit", async (req, res, next) => {
  try {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرّف غير صالح" } });
    // getPermitDetailById filters deleted_at, but audit for a deleted permit should
    // still be viewable by its owner, so fall back to the owner-scoped audit rows.
    const permit = await getPermitDetailById(id.data, req.auth!.user.id);
    const result = await listAuditLogs({
      userId: req.auth!.user.id,
      entityType: "disbursement_permit",
      entityId: id.data,
      limit: 100,
      offset: 0,
    });
    if (!permit && result.total === 0) return res.status(404).json({ error: { code: "NOT_FOUND", message: "إذن الصرف غير موجود" } });
    res.json({ data: result.rows, total: result.total });
  } catch (err) { next(err); }
});