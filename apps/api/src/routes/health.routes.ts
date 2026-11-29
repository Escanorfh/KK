import { Router } from "express";
import type { ApiHealthResponse } from "@disbursement/contracts";
import { checkDatabaseConnection } from "@disbursement/database";

export const healthRouter = Router();

healthRouter.get("/api/health", (_req, res) => {
  const payload: ApiHealthResponse = {
    status: "ok",
    service: "disbursement-api",
    timestamp: new Date().toISOString(),
  };
  res.json(payload);
});

healthRouter.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

healthRouter.get("/api/health/db", async (_req, res) => {
  try {
    const db = await checkDatabaseConnection();
    res.json({
      status: "ok",
      database: "connected",
      timestamp: db.now,
    });
  } catch (error) {
    console.error("Database health check failed", error);
    res.status(503).json({
      status: "error",
      database: "disconnected",
      error: {
        code: "DB_UNAVAILABLE",
        message: "تعذر الاتصال بقاعدة البيانات",
      },
    });
  }
});