import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { getPermitReports } from "../services/report.service";

export const reportsRouter = Router();
reportsRouter.use("/api/reports", requireAuth);

reportsRouter.get("/api/reports/permits", async (req, res, next) => {
  try {
    const q = z.object({
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      projectId: z.string().uuid().optional(),
      projectText: z.string().trim().max(200).optional(),
      sectorId: z.string().uuid().optional(),
      sectorText: z.string().trim().max(200).optional(),
      requestingEntityId: z.string().uuid().optional(),
      requestingEntityText: z.string().trim().max(200).optional(),
      creatorId: z.string().uuid().optional(),
    }).safeParse(req.query);
    if (!q.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معلمات التقرير غير صالحة", details: q.error.flatten() } });
    }
    const report = await getPermitReports(q.data, req.auth!.user.id);
    res.json({ data: report });
  } catch (err) { next(err); }
});
