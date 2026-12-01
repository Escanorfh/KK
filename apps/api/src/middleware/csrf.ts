import type { NextFunction, Request, Response } from "express";
import { getCsrfAllowedOrigins, getEnv, normalizeOrigin } from "../config/env";
import { hashSessionToken } from "../services/session-token";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function hasBearerAuthorization(req: Request): boolean {
  const header = req.header("authorization");
  return typeof header === "string" && /^Bearer\s+\S+$/i.test(header.trim());
}

/**
 * Only cookie-authenticated mutations need CSRF protection. Bearer tokens are not
 * ambient credentials: browsers cannot attach a custom Authorization header
 * cross-origin without a successful CORS preflight. A request carrying both is
 * treated as a bearer/native client so existing native clients keep working.
 */
function isCookieAuthenticated(req: Request): boolean {
  if (!req.auth || hasBearerAuthorization(req)) return false;
  const token = req.cookies?.[getEnv().AUTH_COOKIE_NAME];
  if (typeof token !== "string" || token.length === 0) return false;
  return hashSessionToken(token) === req.auth.session.token_hash;
}

function requestOrigin(req: Request): string {
  const host = req.header("host");
  if (!host) return "";
  try {
    return new URL(`${req.protocol}://${host}`).origin;
  } catch {
    return "";
  }
}

function isTrustedOrigin(req: Request, originHeader: string): boolean {
  const origin = normalizeOrigin(originHeader);
  if (!origin) return false;
  if (origin === requestOrigin(req)) return true;
  return getCsrfAllowedOrigins().includes(origin);
}

function reject(res: Response): void {
  res.status(403).json({
    error: {
      code: "CSRF_FORBIDDEN",
      message: "تعذر التحقق من مصدر الطلب. يرجى تحديث الصفحة والمحاولة مرة أخرى.",
    },
  });
}

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  if (!STATE_CHANGING_METHODS.has(req.method)) return next();
  if (!isCookieAuthenticated(req)) return next();

  const originHeader = req.header("origin");
  const fetchSite = req.header("sec-fetch-site")?.trim().toLowerCase();

  // Native clients and older test clients send neither header. They do not rely on
  // ambient browser cookies in a cross-site context, so preserve compatibility.
  if (!originHeader && !fetchSite) return next();

  // An explicit Origin is authoritative: only same-origin or allow-listed CORS
  // origins may perform cookie-authenticated mutations.
  if (originHeader && !isTrustedOrigin(req, originHeader)) {
    reject(res);
    return;
  }

  // With no Origin, Fetch Metadata is the only signal. same-site includes
  // sibling subdomains, so it is not trusted without an allow-listed Origin.
  if (!originHeader && fetchSite !== "same-origin" && fetchSite !== "none") {
    reject(res);
    return;
  }

  next();
}
