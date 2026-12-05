import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  // Comma-separated allowed origins. Dev accepts both local web ports used by
  // this repo (`npm run dev` = 3000, `next start -p 3001` = 3001); production
  // must set the exact deployed origin(s) in CORS_ORIGIN.
  CORS_ORIGIN: z.string().default("http://localhost:3000,http://localhost:3001"),
  DATABASE_URL: z.string().min(1).optional(),
  DATABASE_SSL: z.enum(["true", "false"]).default("false"),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(5),
  DATABASE_SSL_REJECT_UNAUTHORIZED: z.enum(["true", "false"]).default("true"),
  DATABASE_CA_CERT: z.string().optional(),
  AUTH_SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  AUTH_COOKIE_NAME: z.string().min(1).default("ds_session"),
  AUTH_COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  AUTH_COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  AUTH_COOKIE_DOMAIN: z.string().optional(),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
  // Optional extra origins trusted for cookie-authenticated state-changing requests.
  // Expected CORS origins are always trusted; this is only for additional first-party clients.
  CSRF_ALLOWED_ORIGINS: z.string().optional(),
  LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | undefined;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const message = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${message}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = undefined;
}

export function getCorsOrigins(): string[] {
  return getEnv()
    .CORS_ORIGIN.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Canonicalize an Origin header value (scheme://host[:port]) for exact comparison. */
export function normalizeOrigin(value: string): string {
  try {
    return new URL(value.trim()).origin;
  } catch {
    return "";
  }
}

/** Origins trusted by the CSRF check: configured CORS origins plus optional first-party extras. */
export function getCsrfAllowedOrigins(): string[] {
  const extra = (getEnv().CSRF_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const origins = [...getCorsOrigins(), ...extra]
    .map(normalizeOrigin)
    .filter(Boolean);
  return Array.from(new Set(origins));
}

export function isProduction(): boolean {
  return getEnv().NODE_ENV === "production";
}

export function getCookieSecure(): boolean {
  const env = getEnv();
  if (env.AUTH_COOKIE_SECURE) return env.AUTH_COOKIE_SECURE === "true";
  return env.NODE_ENV === "production";
}
