import "./config/resolve-modules";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";

import authRoutes from "./modules/auth/auth.routes";
import userRoutes from "./modules/users/user.routes";
import projectRoutes from "./modules/projects/project.routes";
import sectorRoutes from "./modules/sectors/sector.routes";
import equipmentRoutes from "./modules/equipments/equipment.routes";
import transferRoutes from "./modules/transfers/transfer.routes";
import dailylogRoutes from "./modules/dailylogs/dailylog.routes";
import maintenanceRoutes from "./modules/maintenance/maintenance.routes";
import partScheduleRoutes from "./modules/part-schedules/partSchedule.routes";
import oilConsumptionRoutes from "./modules/oil-consumptions/oilConsumption.routes";
import faultRoutes from "./modules/faults/fault.routes";
import repairOrderRoutes from "./modules/repair-orders/repairOrder.routes";
import needRequestRoutes from "./modules/need-requests/needRequest.routes";
import reviewRoutes from "./modules/review/review.routes";
import dashboardRoutes from "./modules/dashboard/dashboard.routes";
import dataRoutes from "./modules/data/data.routes";
import inventoryRoutes from "./modules/inventory/inventory.routes";
import syncRoutes from "./modules/sync/sync.routes";
import cronRoutes from "./modules/cron/cron.routes";
import prisma from "./config/prisma";
import { Prisma } from "@prisma/client";
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDbConnectionError } from "./utils/db";
import { isKnownPrismaError, mapPrismaError } from "./utils/prismaError";
import { isDesktopMode } from "./config/runtimeMode";

const app = express();

// CORS_ORIGIN قائمة مفصولة بفواصل: واجهة Vercel + التطبيق المحلي + نسخة سطح المكتب
// بدون قيمة: نسمح لكل أصل محلي (localhost/127.0.0.1/Electron) ونُردّ أصل الطلب للباقي
const corsOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      // Electron غالبًا ما يرسل Origin فارغًا أو file:// — نسماح به دائمًا
      if (!origin) return callback(null, true);
      // السماح بكل أصل محلي (تطبيق Electron + المتصفح المحلي)
      if (
        origin.includes("localhost") ||
        origin.includes("127.0.0.1") ||
        origin.includes("electron") ||
        origin.startsWith("file://")
      ) {
        return callback(null, true);
      }
      // أصل محدد في CORS_ORIGIN أو إرجاع أصل الطلب
      if (corsOrigins.length) {
        return callback(null, corsOrigins.includes(origin) ? origin : corsOrigins[0]);
      }
      return callback(null, origin);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: "12mb" }));
app.use(morgan("dev"));

// بيانات أي قائمة بتتغير لحظة الحفظ، وكاش HTTP (خاصة في تطبيق الـ .exe) بيخدم نسخة قديمة
app.set("etag", false);
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

// فحص قاعدة البيانات منفصل عن فحص السيرفر: Neon النائم بياخد ثواني عشان يصحى
// اللوج الكامل في سجل المنصة بس — الرد العام مفيهوش عنوان اتصال ولا كلمة سر

// Wasmer ما بيديناش سطر اللوج الموسّع، فالـ presence بس هو التشخيص: المتغيّرات اتشالت ولا لأ،
// وأسماء/أحجام ملفات الـ engine الموجودة فعلًا في صورة التشغيل. مفيش أي قيمة سرية في الرد.
function engineFiles(dir: string): { name: string; bytes: number }[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => /engine/i.test(name) && !/\.tmp\d+$/.test(name))
    .slice(0, 10)
    .map((name) => {
      try {
        return { name, bytes: statSync(path.join(dir, name)).size };
      } catch {
        return { name, bytes: -1 };
      }
    });
}

// هدف الاتصال من غير أي بيانات اعتماد: يوضّح بس هل الـURL بيشاور على المضيف المتوقع ولا لأ
function dbTarget(url: string) {
  if (!url.trim()) return null;
  try {
    const parsed = new URL(url);
    return {
      protocol: parsed.protocol.replace(":", ""),
      host: parsed.hostname || null,
      port: parsed.port || "5432",
      params: [...new Set(parsed.searchParams.keys())].sort(),
    };
  } catch {
    return { protocol: null, host: null, port: null, params: [], parseError: true };
  }
}

// تصنيف رسالة Prisma لسبب آمن للنشر — الرسالة الخام فيها عنوان/مستخدم القاعدة فبتفضل في اللوج بس
function dbErrorReason(message: string): string {
  const m = message.toLowerCase();
  if (/environment variable not found|url must start with/.test(m)) return "config-error";
  if (/could not locate the query engine|query engine .*not found/.test(m)) return "engine-not-found";
  if (/unable to require|failed to load|error loading shared library|libssl|libcrypto|cannot open shared object/.test(m)) {
    return "engine-load-failed";
  }
  if (/self-signed certificate|certificate|ssl|tls/.test(m)) return "tls-error";
  if (/authentication failed|password authentication|sasl|p1000/.test(m)) return "auth-failed";
  if (/does not exist|p1003/.test(m)) return "database-not-found";
  if (/can't reach database server|econnrefused|enotfound|etimedout|eai_again|getaddrinfo|p1001/.test(m)) {
    return "db-unreachable";
  }
  return "unknown";
}

function runtimeProbe() {
  const root = process.cwd();
  const generated = path.join(root, "node_modules", ".prisma", "client");
  const packaged = path.join(root, "node_modules", "@prisma", "engines");
  let version = "unknown";
  try {
    version = Prisma.prismaVersion.client;
  } catch {
    /* client غير مولّد */
  }
  return {
    env: {
      DATABASE_URL: Boolean(process.env.DATABASE_URL),
      DIRECT_URL: Boolean(process.env.DIRECT_URL),
      PRISMA_QUERY_ENGINE_LIBRARY: Boolean(process.env.PRISMA_QUERY_ENGINE_LIBRARY),
    },
    dbTarget: dbTarget(process.env.DATABASE_URL ?? ""),
    runtime: { platform: os.platform(), arch: os.arch(), node: process.version },
    prismaClient: version,
    generatedClient: { exists: existsSync(generated), engines: engineFiles(generated) },
    packagedEngines: { exists: existsSync(packaged), engines: engineFiles(packaged) },
  };
}

// الأعمدة اللي كود السيرفر بيعتمد عليها — نفس ترتيب migrations-manual/2026-11-05-need-request-sector.sql.
// فحص قراءة فقط: بيقول فورًا هل بنية القاعدة لاحقة الكود ولا لأ، من غير ما نكشف أي قيمة اتصال.
const REQUIRED_COLUMNS: Record<string, string[]> = {
  Sector: ["managersRoomId", "managersRoomTitle"],
  NeedRequest: ["sectorId"],
  DailyLog: ["projectCode", "contextSource"],
  Maintenance: ["clientRequestId", "contextSource"],
};

async function missingColumns(): Promise<string[]> {
  const present = new Map<string, Set<string>>();
  const tables = Object.keys(REQUIRED_COLUMNS);
  if (isDesktopMode()) {
    for (const table of tables) {
      const rows = (await prisma.$queryRawUnsafe(`PRAGMA table_info("${table}")`)) as { name: string }[];
      present.set(table, new Set(rows.map((r) => r.name)));
    }
  } else {
    const rows = (await prisma.$queryRawUnsafe(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_name IN ('Sector', 'NeedRequest', 'DailyLog', 'Maintenance')"
    )) as { table_name: string; column_name: string }[];
    for (const row of rows) {
      if (!present.has(row.table_name)) present.set(row.table_name, new Set());
      present.get(row.table_name)!.add(row.column_name);
    }
  }
  const missing: string[] = [];
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const have = present.get(table);
    if (!have) continue; // الجدول نفسه مش ظاهر للفحص — حالة تانية بيتكفل بيها الكود تحت
    for (const column of columns) if (!have.has(column)) missing.push(`${table}.${column}`);
  }
  return missing;
}

const SCHEMA_MIGRATION_FILE = "backend/prisma/migrations-manual/2026-11-13-review-hardening.sql";

app.get("/api/health/db", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    let missing: string[] = [];
    try {
      missing = await missingColumns();
    } catch {
      // ما نخلّيش التشخيص الإضافي يقلب الفحص نفسه خطأ
    }
    res.json({
      db: "ok",
      schema: missing.length
        ? { ok: false, missing, migration: SCHEMA_MIGRATION_FILE }
        : { ok: true },
    });
  } catch (err) {
    const e = err as { code?: string; errorCode?: string };
    const message = err instanceof Error ? err.message : String(err);
    const reason = dbErrorReason(message);
    console.error("health/db:", reason, e.code || e.errorCode || "-", message);
    const body: {
      db: "error";
      code: string;
      errorType: string;
      reason: string;
      probe?: ReturnType<typeof runtimeProbe>;
      detail?: string;
    } = {
      db: "error",
      code: e.code || e.errorCode || "SEE_LOG",
      errorType: err instanceof Error ? err.constructor.name : "unknown",
      reason,
      probe: runtimeProbe(),
    };
    // HEALTH_DEBUG=1 يكشف النص من المتصفح بدل سجل المنصة، بعد حجب أي "مستخدم:كلمة_سر@" أو password=
    if (process.env.HEALTH_DEBUG === "1") {
      body.detail = message
        .replace(/([a-z]+:\/\/)[^\s@"']+@/gi, "$1***@")
        .replace(/password=[^\s&"']+/gi, "password=***")
        .replace(/\s+/g, " ")
        .slice(0, 400);
    }
    res.status(503).json(body);
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/sectors", sectorRoutes);
app.use("/api/equipments", equipmentRoutes);
app.use("/api/dailylogs", dailylogRoutes);
app.use("/api/maintenance", maintenanceRoutes);
app.use("/api/part-schedules", partScheduleRoutes);
app.use("/api/oil-consumptions", oilConsumptionRoutes);
app.use("/api/faults", faultRoutes);
app.use("/api/repair-orders", repairOrderRoutes);
app.use("/api/need-requests", needRequestRoutes);
app.use("/api/transfers", transferRoutes);
app.use("/api/review", reviewRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/data", dataRoutes);
app.use("/api/inventory", inventoryRoutes);
app.use("/api/sync", syncRoutes);
app.use("/api/cron", cronRoutes);

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ message: "المسار غير موجود" });
  }
  res.status(404).json({
    message:
      "هذا خادم EFMS الخلفي (API) — افتح الواجهة على http://localhost:5173",
    health: "/api/health",
  });
});

export function errorHandler(
  err: Error & { status?: number; code?: string },
  _req: express.Request,
  res: express.Response,
  _next: express.NextFunction
) {
  console.error(err);

  if (isDbConnectionError(err)) {
    return res.status(503).json({
      message: "تعذّر الاتصال بقاعدة البيانات — أعد المحاولة بعد لحظات",
    });
  }

  const prismaError = mapPrismaError(err);
  if (prismaError) {
    return res.status(prismaError.status).json({ message: prismaError.message });
  }

  // P2022 = العمود أو الجدول اللي الكود بيطلبه مش موجود في القاعدة، أي بنية أقدم من الكود.
  // «خطأ غير متوقع» ما بتقولش للمنفّذ يعمل إيه — اسم العمود وملف الترحيل بيقفلوا الشكوى.
  if (isKnownPrismaError(err) && err.code === "P2022") {
    const meta = (err as { meta?: { model?: string; modelName?: string; column?: string } }).meta;
    const rawColumn = meta?.column ?? "";
    const model = meta?.model ?? meta?.modelName ?? "";
    // Prisma بيبعته أحيانًا «Sector.managersRoomId» وأحيانًا اسم العمود بس مع اسم الموديل
    const column = rawColumn.includes(".") ? rawColumn : [model, rawColumn].filter(Boolean).join(".");
    // كل عمود جديد ليه ملف ترحيل خاص بيه — نوجّه للملف الصح بدل ملف ثابت قديم.
    const columnFile = column.includes("serialNumber")
      ? "backend/prisma/migrations-manual/2026-11-17-equipment-serial-number.sql"
      : SCHEMA_MIGRATION_FILE;
    return res.status(500).json({
      message: `بنية قاعدة البيانات أقدم من كود السيرفر${
        column ? ` — العمود «${column}» غير موجود` : ""
      }؛ نفّذ ملف الترحيل ${columnFile}`,
    });
  }

  // P2021 = الجدول نفسه غير موجود (ترحيل يدوي لسه مااتطبّقش على البيئة).
  if (isKnownPrismaError(err) && err.code === "P2021") {
    const meta = (err as { meta?: { table?: string; modelName?: string } }).meta;
    const table = meta?.table ?? meta?.modelName ?? "";
    const file = table.includes("EquipmentAssignment")
      ? "backend/prisma/migrations-manual/2026-11-11-equipment-assignment-history.sql"
      : "backend/prisma/migrations-manual";
    return res.status(500).json({
      message: `جدول قاعدة البيانات${
        table ? ` «${table}»` : ""
      } غير موجود — طبّق ملف الترحيل ${file}`,
    });
  }

  if (err.status && err.status !== 500) {
    return res.status(err.status).json({ message: err.message });
  }

  // مؤقتًا: نعرض سبب الخطأ نفسه بدل الرسالة العامة لحد ما نثبّت المشكلة.
  const detail = `${err.name ?? "Error"}: ${err.message ?? ""}`;
  res.status(500).json({
    message: `حدث خطأ غير متوقع في الخادم — ${detail}`,
    debug: { name: err.name, message: err.message, code: err.code },
  });
}

app.use(errorHandler);

export default app;
