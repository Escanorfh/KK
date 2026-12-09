import { timingSafeEqual } from "crypto";
import type { Request, Response, NextFunction } from "express";
import type { Role } from "@prisma/client";
import { verifyToken } from "../utils/jwt";
import { scopeProjectIds } from "../utils/scope";
import prisma from "../config/prisma";

function safeTokenEqual(presented: string, configured: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * مستخدم التوكن الخارجي (ربط الأنظمة): EFMS_API_TOKEN_USERNAME إن ضُبط،
 * وإلا أول مستخدم ROOT نشط. النداءات بهذا التوكن تُحسب على هذا المستخدم.
 */
async function resolveIntegrationUser(): Promise<{ id: number; role: Role; name: string } | null> {
  const username = (process.env.EFMS_API_TOKEN_USERNAME || "").trim();
  const found = username
    ? await prisma.user.findFirst({
        where: { name: username, active: true },
        select: { id: true, role: true, name: true },
      })
    : await prisma.user.findFirst({
        where: { role: "ROOT", active: true },
        orderBy: { id: "asc" },
        select: { id: true, role: true, name: true },
      });
  return found ?? null;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const presented = header.slice(7).trim();
  let payload: { id: number; role: Role; name: string };
  try {
    payload = verifyToken(presented);
  } catch {
    const configured = (process.env.EFMS_API_TOKEN || "").trim();
    const integrationUser =
      configured && safeTokenEqual(presented, configured) ? await resolveIntegrationUser() : null;
    if (!integrationUser) {
      return res.status(401).json({ message: "Invalid or expired token" });
    }
    payload = integrationUser;
  }
  req.user = payload;
  const userScope = await scopeProjectIds(payload);
  req.scope = userScope;

  // Phase B: المشروع النشط يُقرأ من الهيدر (X-Active-Project-Id) ويثبّت نطاق العمل.
  // للأدوار ذات الصلاحية الكاملة (ROOT/ADMIN/GPS) لا يُحدّد النطاق بمشروع واحد — يبقون يرون كل البيانات.
  const rawActive = req.headers["x-active-project-id"];
  const activeProjectId = Array.isArray(rawActive) ? Number(rawActive[0]) : Number(rawActive ?? 0);
  if (Number.isFinite(activeProjectId) && activeProjectId > 0) {
    const allowed = userScope === null ? true : userScope.includes(activeProjectId);
    if (!allowed) {
      return res.status(403).json({ message: "Forbidden: المشروع المختار خارج نطاق الصلاحية" });
    }
    req.activeProjectId = activeProjectId;
    if (userScope !== null) {
      req.scope = [activeProjectId];
    }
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
