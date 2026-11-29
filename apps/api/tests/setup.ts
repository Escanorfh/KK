process.env.NODE_ENV = "test";
process.env.DATABASE_SSL = process.env.DATABASE_SSL ?? "false";
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://postgres@127.0.0.1:55433/disbursement_test";
process.env.AUTH_COOKIE_SECURE = process.env.AUTH_COOKIE_SECURE ?? "false";
process.env.AUTH_COOKIE_SAME_SITE = process.env.AUTH_COOKIE_SAME_SITE ?? "lax";