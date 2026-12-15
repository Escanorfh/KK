import type { Request, Response, NextFunction } from "express";
import * as inventoryService from "./inventory.service";
import { ManagersApiError } from "../../utils/managers";

/**
 * GET /api/inventory?projectId=
 * - يتحقق أن المشروع ضمن نطاق المستخدم (req.scope من requireAuth) قبل أي نداء لـ MMS.
 * - أخطاء MMS تُترجم لأكواد مستقرة للواجهة، ولا تُحوَّل أبداً لبيانات فارغة/وهمية.
 */
export async function getInventory(req: Request, res: Response, next: NextFunction) {
  try {
    const { projectId } = (req as Request & { validatedQuery: { projectId: number } }).validatedQuery;

    const scope = req.scope;
    if (scope !== null && scope !== undefined && !scope.includes(projectId)) {
      return res.status(403).json({
        error: {
          code: "PROJECT_ACCESS_DENIED",
          message: "المشروع المطلوب خارج نطاق صلاحية حسابك",
        },
        message: "المشروع المطلوب خارج نطاق صلاحية حسابك",
      });
    }

    const result = await inventoryService.getProjectInventory(projectId);
    return res.json(result);
  } catch (err) {
    if (err instanceof ManagersApiError) {
      const code =
        err.upstreamStatus === 530 || err.upstreamStatus === 503
          ? "MMS_UNAVAILABLE"
          : err.upstreamStatus === 401
            ? "MMS_AUTH_FAILED"
            : err.status === 501
              ? "MMS_UPSTREAM_ERROR"
              : "MMS_UPSTREAM_ERROR";
      const timings = /timeout|timed out|abort/i.test(err.message);
      return res.status(err.status >= 400 && err.status < 600 ? err.status : 502).json({
        error: {
          code: timings ? "MMS_TIMEOUT" : code,
          message: err.message,
        },
        message: err.message,
      });
    }
    return next(err);
  }
}
