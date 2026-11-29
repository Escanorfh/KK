import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { syncPushSchema, syncPullSchema } from "@disbursement/validation";
import { findDeviceByUuidForUser } from "../repositories/device.repository";
import { applySyncOperation, listChangesSince } from "../repositories/sync.repository";

export const syncRouter = Router();
syncRouter.use("/api/sync", requireAuth);

syncRouter.post("/api/sync/push", async (req, res, next) => {
  try {
    const parsed = syncPushSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "بيانات المزامنة غير صالحة", details: parsed.error.flatten() },
      });
    }

    const auth = req.auth!;
    const device = await findDeviceByUuidForUser(parsed.data.deviceId, auth.user.id);
    if (!device || device.status !== "active") {
      return res.status(403).json({
        error: { code: "DEVICE_NOT_AUTHORIZED", message: "الجهاز غير مسجل أو غير مصرح لهذا المستخدم" },
      });
    }

    const results = [];
    for (const op of parsed.data.operations) {
      const result = await applySyncOperation({
        operationId: op.operationId,
        idempotencyKey: op.idempotencyKey,
        deviceId: device.id,
        userId: auth.user.id,
        entityType: op.entityType,
        entityId: op.entityId,
        operationType: op.operationType,
        baseVersion: op.baseVersion ?? null,
        payload: op.payload,
      });
      results.push(result);
    }

    return res.status(200).json({ results });
  } catch (err) {
    next(err);
  }
});

syncRouter.get("/api/sync/pull", async (req, res, next) => {
  try {
    const parsed = syncPullSchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({
        error: { code: "VALIDATION_ERROR", message: "معلمات السحب غير صالحة", details: parsed.error.flatten() },
      });
    }

    const deviceUuid = typeof req.query.deviceId === "string" ? req.query.deviceId : undefined;
    if (deviceUuid) {
      const auth = req.auth!;
      const device = await findDeviceByUuidForUser(deviceUuid, auth.user.id);
      if (!device || device.status !== "active") {
        return res.status(403).json({
          error: { code: "DEVICE_NOT_AUTHORIZED", message: "الجهاز غير مسجل أو غير مصرح لهذا المستخدم" },
        });
      }
    }

    const changes = await listChangesSince(parsed.data.cursor, parsed.data.limit);
    return res.status(200).json({ data: changes });
  } catch (err) {
    next(err);
  }
});