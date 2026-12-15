import type { Request, Response, NextFunction } from "express";
import * as syncService from "./sync.service";
import { validate, validateQuery } from "../../middleware/validate.middleware";
import { syncPushSchema, syncPullQuerySchema } from "./sync.schemas";

export const validatePush = validate(syncPushSchema);
export const validatePull = validateQuery(syncPullQuerySchema);

/** POST /api/sync/push — تطبيق عمليات Outbox بنتائج مستقلة لكل operationId (منع التكرار عبر clientRequestId) */
export async function push(req: Request, res: Response, next: NextFunction) {
  try {
    const body = req.body as { deviceId: string; operations: Parameters<typeof syncService.pushOperations>[2] };
    const actor = { id: req.user!.id, role: req.user!.role as string };
    const result = await syncService.pushOperations(actor, body.deviceId, body.operations, req.scope);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** GET /api/sync/pull?cursor=&limit=&projectId= — تغييرات الخادم بعد الـ cursor ضمن نطاق المستخدم */
export async function pull(req: Request, res: Response, next: NextFunction) {
  try {
    const q = (req as Request & { validatedQuery: { cursor?: string; limit?: number; projectId?: number } }).validatedQuery;
    const result = await syncService.pullChanges(q.cursor, q.limit ?? 200, req.scope, q.projectId);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

/** GET /api/sync/status — وقت الخادم وأحدث تحديث ضمن النطاق ووضع التشغيل */
export async function status(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await syncService.syncStatus(req.scope));
  } catch (err) {
    next(err);
  }
}
