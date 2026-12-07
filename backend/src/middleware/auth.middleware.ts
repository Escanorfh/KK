import type { Request, Response, NextFunction } from "express";
import type { Role } from "@prisma/client";
import { verifyToken } from "../utils/jwt";
import { scopeProjectIds } from "../utils/scope";

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  let payload: { id: number; role: Role; name: string };
  try {
    payload = verifyToken(header.slice(7));
  } catch {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
  req.user = payload;
  const userScope = await scopeProjectIds(payload);
  req.scope = userScope;

  // Phase B: المشروع النشط يُقرأ من الهيدر (X-Active-Project-Id) ويثبّت نطاق العمل.
  const rawActive = req.headers["x-active-project-id"];
  const activeProjectId = Array.isArray(rawActive) ? Number(rawActive[0]) : Number(rawActive ?? 0);
  if (Number.isFinite(activeProjectId) && activeProjectId > 0) {
    const allowed = userScope === null ? true : userScope.includes(activeProjectId);
    if (!allowed) {
      return res.status(403).json({ message: "Forbidden: المشروع المختار خارج نطاق الصلاحية" });
    }
    req.activeProjectId = activeProjectId;
    req.scope = [activeProjectId];
  }

  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden" });
    }
    next();
  };
}
