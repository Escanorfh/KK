import type { NextFunction, Request, Response } from "express";
import { getEnv } from "../config/env";
import { hashSessionToken } from "../services/session-token";
import { findActiveSessionByTokenHash } from "../repositories/session.repository";
import { findUserById, toPublicUser } from "../repositories/user.repository";
import { findDeviceByUuidForUser, touchDevice } from "../repositories/device.repository";

function extractToken(req: Request): string | null {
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

export async function attachAuthContext(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractToken(req);
    if (!token) return next();

    const tokenHash = hashSessionToken(token);
    const session = await findActiveSessionByTokenHash(tokenHash);
    if (!session) return next();

    const user = await findUserById(session.user_id);
    if (!user || user.status !== "active") return next();

    let device;
    const deviceUuid = req.header("x-device-id");
    if (deviceUuid) {
      const found = await findDeviceByUuidForUser(deviceUuid, user.id);
      if (found && found.status === "active") {
        device = found;
        await touchDevice(found.id).catch(() => undefined);
      }
    }

    req.auth = {
      user: toPublicUser(user),
      session,
      device,
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth) {
    res.status(401).json({
      error: {
        code: "UNAUTHORIZED",
        message: "يجب تسجيل الدخول للوصول إلى هذا المورد",
      },
    });
    return;
  }
  next();
}

// Minimal restriction for the temporary bootstrap password. Only the endpoints
// needed to finish (or abandon) the first-login flow remain reachable.
const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/me",
  "/api/auth/change-password",
  "/api/auth/logout",
]);

export function requirePasswordChanged(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth?.user.password_change_required) return next();
  if (PASSWORD_CHANGE_ALLOWED_PATHS.has(req.path)) return next();

  res.status(403).json({
    error: {
      code: "PASSWORD_CHANGE_REQUIRED",
      message: "يجب تغيير كلمة المرور المؤقتة قبل المتابعة",
    },
  });
}