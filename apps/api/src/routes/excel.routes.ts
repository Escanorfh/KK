import { Router } from "express";
import multer from "multer";
import crypto from "node:crypto";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { generateTemplateWorkbook, buildImportPreview, commitImport, listImportHistory, buildExportWorkbook } from "../services/excel.service";

export const excelRouter = Router();
excelRouter.use("/api/excel", requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function isExcelFile(file: Express.Multer.File) {
  const name = (file.originalname || "").toLowerCase();
  const extOk = name.endsWith(".xlsx");
  const mimeOk = [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
  ].includes(file.mimetype);
  return extOk && mimeOk;
}

function hasXlsxSignature(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05) && (buffer[3] === 0x04 || buffer[3] === 0x06);
}

excelRouter.get("/api/excel/template", async (_req, res, next) => {
  try {
    const buf = await generateTemplateWorkbook();
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", "attachment; filename*=UTF-8''%D9%82%D8%A7%D9%84%D8%A8_%D8%A7%D8%B3%D8%AA%D9%8A%D8%B1%D8%A7%D8%AF_%D8%A3%D8%B0%D9%88%D9%86%D8%A7%D8%AA_%D8%A7%D9%84%D8%B5%D8%B1%D9%81_v1.xlsx");
    res.send(buf);
  } catch (err) { next(err); }
});

excelRouter.post("/api/excel/import/preview", upload.single("file"), async (req, res, next) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: { code: "FILE_REQUIRED", message: "ملف الإكسل مطلوب" } });
    if (!isExcelFile(file)) return res.status(400).json({ error: { code: "INVALID_FILE_TYPE", message: "يجب رفع ملف إكسل بصيغة .xlsx" } });
    if (!hasXlsxSignature(file.buffer)) return res.status(400).json({ error: { code: "INVALID_EXCEL", message: "الملف ليس ملف إكسل صالحًا أو أنه تالف." } });
    const operationId = typeof req.body?.operationId === "string" && req.body.operationId ? req.body.operationId : crypto.randomUUID();
    const preview = await buildImportPreview(file.buffer, file.originalname || "import.xlsx", operationId);
    res.json({ data: preview });
  } catch (err: any) {
    if (err?.message?.includes("FILE_TOO_LARGE") || err?.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ error: { code: "FILE_TOO_LARGE", message: "حجم الملف يتجاوز الحد المسموح (5MB)" } });
    }
    return res.status(400).json({ error: { code: "INVALID_EXCEL", message: "تعذر قراءة ملف الإكسل. تأكد من أن الملف صالح وغير تالف." } });
  }
});

excelRouter.post("/api/excel/import/commit", upload.single("file"), async (req, res, next) => {
  try {
    const file = req.file;
    const operationId = String(req.body?.operationId || "");
    const mode = String(req.body?.mode || "");
    if (!file) return res.status(400).json({ error: { code: "FILE_REQUIRED", message: "ملف الإكسل مطلوب" } });
    if (!isExcelFile(file)) return res.status(400).json({ error: { code: "INVALID_FILE_TYPE", message: "يجب رفع ملف إكسل بصيغة .xlsx" } });
    if (!hasXlsxSignature(file.buffer)) return res.status(400).json({ error: { code: "INVALID_EXCEL", message: "الملف ليس ملف إكسل صالحًا أو أنه تالف." } });
    if (!/^[0-9a-fA-F-]{36}$/.test(operationId)) return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معرف عملية الاستيراد غير صالح" } });
    if (mode !== "cancel" && mode !== "import_valid") return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "وضع الاستيراد غير صالح" } });

    const auth = req.auth!;
    const result = await commitImport(file.buffer, file.originalname || "import.xlsx", operationId, mode as any, auth.user.id, auth.device?.id ?? null);
    res.json({ data: result });
  } catch (err: any) {
    if (err?.code === "DUPLICATE_IMPORT") {
      return res.status(409).json({ error: { code: "DUPLICATE_IMPORT", message: "تم تنفيذ عملية الاستيراد نفسها مسبقًا." } });
    }
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ error: { code: "FILE_TOO_LARGE", message: "حجم الملف يتجاوز الحد المسموح (5MB)" } });
    }
    next(err);
  }
});

excelRouter.get("/api/excel/import/history", async (req, res, next) => {
  try {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    const result = await listImportHistory(req.auth!.user.id, limit, offset);
    res.json(result);
  } catch (err) { next(err); }
});

excelRouter.get("/api/excel/export/permits", async (req, res, next) => {
  try {
    const q = z.object({
      projectId: z.string().uuid().optional(),
      projectText: z.string().trim().max(200).optional(),
      sectorId: z.string().uuid().optional(),
      requestingEntityId: z.string().uuid().optional(),
      sectorText: z.string().trim().max(200).optional(),
      requestingEntityText: z.string().trim().max(200).optional(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      archiveMode: z.enum(["true", "false"]).optional(),
    }).safeParse(req.query);
    if (!q.success) {
      return res.status(400).json({ error: { code: "VALIDATION_ERROR", message: "معلمات التصدير غير صالحة", details: q.error.flatten() } });
    }
    const result = await buildExportWorkbook({ ...q.data, archiveMode: q.data.archiveMode === "true" }, req.auth!.user.id);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const archiveFlag = q.data.archiveMode === "true";
    const filename = archiveFlag
      ? "تصدير_أرشيف_أذونات_الصرف.xlsx"
      : "تصدير_أذونات_الصرف.xlsx";
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader("X-Exported-Count", String(result.exportedCount));
    res.setHeader("X-Deleted-Count", String(result.deletedCount));
    res.send(result.buffer);
  } catch (err) { next(err); }
});
