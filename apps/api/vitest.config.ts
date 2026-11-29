import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";
import path from "node:path";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globals: true,
    hookTimeout: 30000,
    testTimeout: 30000,
    setupFiles: ["tests/setup.ts"],
    fileParallelism: false,
    env: {
      NODE_ENV: "test",
      DATABASE_SSL: "false",
      AUTH_SESSION_TTL_HOURS: "12",
      AUTH_COOKIE_NAME: "ds_session",
      AUTH_COOKIE_SECURE: "false",
      AUTH_COOKIE_SAME_SITE: "lax",
      CORS_ORIGIN: "http://localhost:3000",
      TRUST_PROXY: "false",
      LOGIN_RATE_LIMIT_WINDOW_MS: "900000",
      LOGIN_RATE_LIMIT_MAX: "100",
    },
  },
  resolve: {
    alias: {
      "@disbursement/database": path.resolve(__dirname, "../../packages/database/src/index.ts"),
      "@disbursement/validation": path.resolve(__dirname, "../../packages/validation/src/index.ts"),
      "@disbursement/contracts": path.resolve(__dirname, "../../packages/contracts/src/index.ts"),
      "@disbursement/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
    },
  },
});