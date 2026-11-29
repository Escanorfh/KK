import express from "express";
import cors from "cors";
import helmet from "helmet";
import type { ApiHealthResponse } from "@disbursement/contracts";

export const app = express();

app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN?.split(",").map((s) => s.trim()) ?? ["http://localhost:3000"],
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  const payload: ApiHealthResponse = {
    status: "ok",
    service: "disbursement-api",
    timestamp: new Date().toISOString(),
  };
  res.json(payload);
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "حدث خطأ داخلي في الخادم",
    },
  });
});
