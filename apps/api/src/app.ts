import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { getCorsOrigins, getEnv } from "./config/env";
import { attachAuthContext, requirePasswordChanged } from "./middleware/auth";
import { csrfProtection } from "./middleware/csrf";
import { healthRouter } from "./routes/health.routes";
import { authRouter } from "./routes/auth.routes";
import { deviceRouter } from "./routes/device.routes";
import { referenceDataRouter } from "./routes/reference-data.routes";
import { permitsRouter } from "./routes/permits.routes";
import { auditRouter } from "./routes/audit.routes";
import { syncRouter } from "./routes/sync.routes";
import { excelRouter } from "./routes/excel.routes";
import { reportsRouter } from "./routes/reports.routes";

export const app = express();

if (getEnv().TRUST_PROXY === "true") {
  app.set("trust proxy", 1);
}

app.use(helmet());
app.use(
  cors({
    origin: getCorsOrigins(),
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(attachAuthContext);
app.use(requirePasswordChanged);
app.use(csrfProtection);

app.use(healthRouter);
app.use(authRouter);
app.use(deviceRouter);
app.use(referenceDataRouter);
app.use(permitsRouter);
app.use(auditRouter);
app.use(syncRouter);
app.use(excelRouter);
app.use(reportsRouter);

app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "المسار المطلوب غير موجود",
    },
  });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({
      error: { code: "FILE_TOO_LARGE", message: "حجم الملف يتجاوز الحد المسموح (5MB)" },
    });
  }
  console.error("Unhandled API error", err);
  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "حدث خطأ داخلي في الخادم",
    },
  });
});

export default app;
