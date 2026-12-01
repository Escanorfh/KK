import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { listAuditLogs } from "../repositories/audit.repository";

export const auditRouter = Router();
auditRouter.use("/api/audit-logs", requireAuth);

auditRouter.get("/api/audit-logs", async (req, res, next) => {
  try {
    const q = z.object({
      entityType: z.string().optional(),
      entityId: z.string().uuid().optional(),
      action: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }).safeParse(req.query);
    if (!q.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معلمات غير صالحة", details: q.error.flatten() } });
    }
    const result = await listAuditLogs({ ...q.data, userId: req.auth!.user.id });
    res.json({ data: result.rows, total: result.total, limit: q.data.limit ?? 50, offset: q.data.offset ?? 0 });
  } catch (err) { next(err); }
});