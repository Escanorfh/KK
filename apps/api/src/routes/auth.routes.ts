import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { getCookieSecure, getEnv } from "../config/env";
import { verifyPassword } from "../services/password";
import { generateSessionToken, hashSessionToken } from "../services/session-token";
import { findUserByUsername, toPublicUser, listUsers } from "../repositories/user.repository";
import { createSession, revokeSessionByTokenHash } from "../repositories/session.repository";
import { findDeviceByUuidForUser } from "../repositories/device.repository";
import { writeAuditLog } from "../repositories/audit.repository";
import { requireAuth } from "../middleware/auth";

export const authRouter = Router();

const loginSchema = z.object({
  username: z.string().min(1, "اسم المستخدم مطلوب"),
  password: z.string().min(1, "كلمة المرور مطلوبة"),
});

const loginLimiter = rateLimit({
  windowMs: getEnv().LOGIN_RATE_LIMIT_WINDOW_MS,
  max: getEnv().LOGIN_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: "TOO_MANY_REQUESTS",
      message: "محاولات تسجيل دخول كثيرة. يرجى المحاولة لاحقًا.",
    },
  },
});

function sessionCookieOptions() {
  const env = getEnv();
  return {
    httpOnly: true,
    secure: getCookieSecure(),
    sameSite: env.AUTH_COOKIE_SAME_SITE as "lax" | "strict" | "none",
    domain: env.AUTH_COOKIE_DOMAIN || undefined,
    path: "/",
  };
}

authRouter.post("/api/auth/login", loginLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: "VALIDATION_ERROR",
          message: "بيانات تسجيل الدخول غير صالحة",
          details: parsed.error.flatten(),
        },
      });
      return;
    }

    const { username, password } = parsed.data;
    const genericFailure = {
      error: {
        code: "INVALID_CREDENTIALS",
        message: "اسم المستخدم أو كلمة المرور غير صحيحة",
      },
    };

    const user = await findUserByUsername(username);
    if (!user || user.status !== "active") {
      await writeAuditLog({
        action: "auth.login_failed",
        entityType: "user",
        metadata: { reason: "invalid_credentials" },
      }).catch(() => undefined);
      res.status(401).json(genericFailure);
      return;
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      await writeAuditLog({
        userId: user.id,
        action: "auth.login_failed",
        entityType: "user",
        entityId: user.id,
        metadata: { reason: "invalid_credentials" },
      }).catch(() => undefined);
      res.status(401).json(genericFailure);
      return;
    }

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const ttlHours = getEnv().AUTH_SESSION_TTL_HOURS;
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
    const session = await createSession({ userId: user.id, tokenHash, expiresAt });

    let device;
    const deviceUuid = req.header("x-device-id");
    if (deviceUuid) {
      const found = await findDeviceByUuidForUser(deviceUuid, user.id);
      if (found && found.status === "active") {
        device = found;
      }
    }

    await writeAuditLog({
      userId: user.id,
      deviceId: device?.id ?? null,
      action: "auth.login_success",
      entityType: "session",
      entityId: session.id,
      metadata: { deviceUuid: device?.device_uuid ?? null },
    }).catch(() => undefined);

    res.cookie(getEnv().AUTH_COOKIE_NAME, token, {
      ...sessionCookieOptions(),
      expires: expiresAt,
    });

    res.status(200).json({
      token,
      user: toPublicUser(user),
      session: {
        id: session.id,
        expiresAt: session.expires_at,
      },
      device: device
        ? {
            id: device.id,
            deviceUuid: device.device_uuid,
            deviceName: device.device_name,
            platform: device.platform,
            appVersion: device.app_version,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post("/api/auth/logout", requireAuth, async (req, res, next) => {
  try {
    const auth = req.auth!;
    await revokeSessionByTokenHash(hashSessionToken(extractTokenFromRequest(req)!));
    await writeAuditLog({
      userId: auth.user.id,
      deviceId: auth.device?.id ?? null,
      action: "auth.logout",
      entityType: "session",
      entityId: auth.session.id,
    }).catch(() => undefined);

    res.clearCookie(getEnv().AUTH_COOKIE_NAME, sessionCookieOptions());
    res.status(200).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get("/api/auth/me", requireAuth, async (req, res) => {
  const auth = req.auth!;
  res.status(200).json({
    user: auth.user,
    session: {
      id: auth.session.id,
      expiresAt: auth.session.expires_at,
    },
    device: auth.device
      ? {
          id: auth.device.id,
          deviceUuid: auth.device.device_uuid,
          deviceName: auth.device.device_name,
          platform: auth.device.platform,
          appVersion: auth.device.app_version,
        }
      : null,
  });
});

authRouter.get("/api/users", requireAuth, async (_req, res, next) => {
  try {
    const users = await listUsers();
    res.json({ data: users });
  } catch (err) { next(err); }
});

function extractTokenFromRequest(req: import("express").Request): string | null {
  const env = getEnv();
  const cookieToken = req.cookies?.[env.AUTH_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.length > 0) return cookieToken;
  const authHeader = req.header("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token) return token;
  }
  return null;
}