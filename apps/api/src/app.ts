import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { getCorsOrigins, getEnv } from "./config/env";
import { attachAuthContext } from "./middleware/auth";
import { healthRouter } from "./routes/health.routes";
import { authRouter } from "./routes/auth.routes";
import { deviceRouter } from "./routes/device.routes";
import { referenceDataRouter } from "./routes/reference-data.routes";
import { permitsRouter } from "./routes/permits.routes";
import { auditRouter } from "./routes/audit.routes";
import { syncRouter } from "./routes/sync.routes";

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

app.use(healthRouter);
app.use(authRouter);
app.use(deviceRouter);
app.use(referenceDataRouter);
app.use(permitsRouter);
app.use(auditRouter);
app.use(syncRouter);

app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "المسار المطلوب غير موجود",
    },
  });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Unhandled API error", err);
  res.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "حدث خطأ داخلي في الخادم",
    },
  });
});
