import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { findDeviceByUuid, upsertDevice } from "../repositories/device.repository";
import { writeAuditLog } from "../repositories/audit.repository";

export const deviceRouter = Router();

const registerDeviceSchema = z.object({
  deviceUuid: z.string().uuid("معرّف الجهاز غير صالح"),
  deviceName: z.string().min(1, "اسم الجهاز مطلوب").max(200),
  platform: z.string().min(1, "نظام التشغيل مطلوب").max(100),
  appVersion: z.string().min(1, "إصدار التطبيق مطلوب").max(100),
});

deviceRouter.post("/api/devices/register", requireAuth, async (req, res, next) => {
  try {
    const parsed = registerDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "بيانات تسجيل الجهاز غير صالحة",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const auth = req.auth!;
    const existing = await findDeviceByUuid(parsed.data.deviceUuid);
    if (existing && existing.user_id !== auth.user.id) {
      res.status(409).json({
        error: {
          code: "DEVICE_CONFLICT",
          message: "معرّف الجهاز مسجل لمستخدم آخر",
        },
      });
      return;
    }

    const device = await upsertDevice({
      deviceUuid: parsed.data.deviceUuid,
      userId: auth.user.id,
      deviceName: parsed.data.deviceName,
      platform: parsed.data.platform,
      appVersion: parsed.data.appVersion,
    });

    await writeAuditLog({
      userId: auth.user.id,
      deviceId: device.id,
      action: "device.registered",
      entityType: "device",
      entityId: device.id,
      metadata: { deviceUuid: device.device_uuid, platform: device.platform },
    }).catch(() => undefined);

    res.status(200).json({
      device: {
        id: device.id,
        deviceUuid: device.device_uuid,
        deviceName: device.device_name,
        platform: device.platform,
        appVersion: device.app_version,
        status: device.status,
        lastSeenAt: device.last_seen_at,
      },
    });
  } catch (err) {
    next(err);
  }
});