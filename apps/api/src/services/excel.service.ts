import ExcelJS from "exceljs";
import crypto from "node:crypto";
import { query, withTransaction } from "@disbursement/database";
import { writeAuditLogWithClient } from "../repositories/audit.repository";
import { invalidatePermitTextValues } from "./permit-text-cache";

export const TEMPLATE_VERSION = "v1";
export const TEMPLATE_SHEET = "بيانات_الأصناف";
export const TEMPLATE_COLUMNS = [
  { key: "lineNumber", header: "م", width: 10, required: false },
  { key: "permitNumber", header: "أمر الصرف", width: 16, required: true },
  { key: "sector", header: "القطاع", width: 20, required: false },
  { key: "project", header: "المشروع", width: 24, required: true },
  { key: "itemName", header: "اسم الصنف", width: 28, required: true },
  { key: "itemCode", header: "كود الصنف", width: 16, required: false },
  { key: "unit", header: "الوحدة", width: 14, required: false },
  { key: "quantity", header: "الكمية", width: 12, required: false },
  { key: "equipmentCode", header: "كود المعدة", width: 16, required: false },
  { key: "itemNotes", header: "ملاحظات", width: 28, required: false },
  { key: "permitDate", header: "التاريخ", width: 14, required: true },
  { key: "recorder", header: "مسجل الطلب", width: 20, required: false },
] as const;

type ColKey = typeof TEMPLATE_COLUMNS[number]["key"];

// خريطة مطابقة عناوين قالب سطح المكتب إلى عناوين الويب، để支持 رفع ملف سطح المكتب عبر واجهة الويب
const DESKTOP_TO_WEB_HEADER_MAP: Record<string, string> = {
  "رقم_الإذن": "أمر الصرف",
  "تاريخ_الإذن": "التاريخ",
  "مفتاح_المgruppe": "أمر الصرف", // مفتاح المجموعة لا يوجد في الويب، يُستخدم كأمر صرف افتراضي للتجميع التلقائي
  "المشروع": "المشروع",
  "القطاع": "القطاع",
  "جهة_الطالب": "مسجل الطلب",
  "اسم_الصنف": "اسم الصنف",
  "الكمية": "الكمية",
  "الوحدة": "الوحدة",
  "ملاحظات_الصنف": "ملاحظات",
  "ملاحظات_الإذن": "",
};

export interface ParsedRow {
  rowNumber: number;
  lineNumber: string;
  permitNumber: string;
  sector: string;
  project: string;
  itemName: string;
  itemCode: string;
  unit: string;
  quantity: string;
  equipmentCode: string;
  itemNotes: string;
  permitDate: string;
  recorder: string;
  // Satisfy TS for fields used in logic
  groupKey?: string;
  requestingEntity?: string;
  permitNotes?: string;
}

export interface RowError { rowNumber: number; field?: string; message: string; }
export interface ValidPermit {
  groupKey: string;
  permitNumber: string;
  permitDate: string;
  projectText: string;
  sectorText: string | null;
  requestingEntityText: string | null;
  recorderText: string | null;
  notes: string | null;
  items: Array<{
    itemName: string;
    itemCode: string | null;
    quantity: number | null;
    unitText: string | null;
    equipmentCode: string | null;
    notes: string | null;
    sourceRows: number[];
  }>;
  sourceRows: number[];
}

export interface ImportPreview {
  operationId: string;
  templateVersion: string;
  fileName: string;
  fileHash: string;
  totalRows: number;
  validPermitCount: number;
  invalidRowCount: number;
  errors: RowError[];
  validPermits: ValidPermit[];
  warnings: string[];
}

function normalizeHeader(v: unknown): string {
  return String(v ?? "").replace(/\s+/g, " ").trim();
}

/**
 * إذا كان العنوان من عناوين قالب سطح المكتب، يتم تحويله إلى عنوان الويب المقابل.
 * العناوين غير المعروفة تُعاد كما هي.
 */
function mapHeaderToWeb(header: string): string {
  return DESKTOP_TO_WEB_HEADER_MAP[header] ?? header;
}

function findHeaderRow(ws: any): { headerRowNumber: number; indexByHeader: Map<string, number> } | null {
  const required = TEMPLATE_COLUMNS.filter((c) => c.required).map((c) => c.header);
  const maxRow = Math.min(ws.rowCount ?? 0, 10);
  for (let rowNumber = 1; rowNumber <= maxRow; rowNumber++) {
    const headers: string[] = [];
    ws.getRow(rowNumber).eachCell({ includeEmpty: true }, (cell: any, colNumber: number) => {
      const raw = normalizeHeader(cell.value);
      headers[colNumber - 1] = mapHeaderToWeb(raw);
    });
    const indexByHeader = new Map<string, number>();
    headers.forEach((h, i) => { if (h) indexByHeader.set(h, i); });
    if (required.every((h) => indexByHeader.has(h))) return { headerRowNumber: rowNumber, indexByHeader };
  }
  return null;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && v && "text" in (v as any)) return String((v as any).text ?? "").trim();
  if (typeof v === "object" && v && "result" in (v as any)) return String((v as any).result ?? "").trim();
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, "0");
    const d = String(v.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(v).trim();
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseDateValue(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`;
  }
  const s = cellText(v);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 20000 && n < 60000) {
      const d = new Date(Math.round((n - 25569) * 86400 * 1000));
      if (!Number.isNaN(d.getTime())) return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,"0")}-${String(d.getUTCDate()).padStart(2,"0")}`;
    }
  }
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) return `${m[3]!}-${m[2]!.padStart(2,"0")}-${m[1]!.padStart(2,"0")}`;
  return null;
}

export async function generateTemplateWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Disbursement System";
  wb.created = new Date();
  const ws = wb.addWorksheet(TEMPLATE_SHEET, { views: [{ rightToLeft: true }] });
  ws.columns = TEMPLATE_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
  ws.getRow(1).alignment = { vertical: "middle", horizontal: "center" };

  const info = wb.addWorksheet("تعليمات", { views: [{ rightToLeft: true }] });
  info.columns = [{ header: "البند", key: "k", width: 28 }, { header: "التفاصيل", key: "v", width: 80 }];
  info.getRow(1).font = { bold: true };
  [
    ["إصدار القالب", TEMPLATE_VERSION],
    ["الغرض", "استيراد أذونات الصرف وأصنافها بنفس تنظيم أعمدة ملف الموقع. كل صف يمثل صنفًا واحدًا ضمن إذن."],
    ["الأعمدة", "م | أمر الصرف | القطاع | المشروع | اسم الصنف | كود الصنف | الوحدة | الكمية | كود المعدة | ملاحظات | التاريخ | مسجل الطلب"],
    ["تجميع الأصناف", "تُجمع الأصناف التي تشترك في أمر الصرف والتاريخ والمشروع والقطاع ومسجل الطلب في إذن واحد."],
    ["الحقول المطلوبة", "أمر الصرف، المشروع، اسم الصنف، التاريخ."],
    ["الحقول الاختيارية", "القطاع، كود الصنف، الوحدة، الكمية، كود المعدة، ملاحظات، مسجل الطلب."],
    ["النص الحر", "تُحفظ قيم المشروع والقطاع والوحدة كما هي دون مطابقة أو إنشاء بيانات مرجعية تلقائيًا."],
    ["التاريخ", "استخدم YYYY-MM-DD أو تاريخ إكسل صالح."],
    ["صف المثال", "صف المثال في ورقة بيانات_الأصناف مثال توضيحي ويمكن حذفه قبل الاستيراد."],
  ].forEach((r) => info.addRow({ k: r[0], v: r[1] }));

  ws.addRow({
    lineNumber: "مثال",
    permitNumber: "1001",
    sector: "اسم القطاع",
    project: "اسم المشروع",
    itemName: "اسم الصنف",
    itemCode: "كود الصنف",
    unit: "قطعة",
    quantity: 2,
    equipmentCode: "كود المعدة",
    itemNotes: "ملاحظة الصنف",
    permitDate: "2026-11-01",
    recorder: "مسجل الطلب",
  });

  ws.eachRow((row, rowNumber) => {
    row.alignment = { vertical: "top", horizontal: "right", wrapText: true };
    if (rowNumber === 2) {
      row.font = { italic: true, color: { argb: "FF475569" } };
    }
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function parseWorkbook(buffer: Buffer): Promise<{ rows: ParsedRow[]; errors: RowError[]; warnings: string[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.getWorksheet(TEMPLATE_SHEET) || wb.worksheets[0];
  if (!ws) return { rows: [], errors: [{ rowNumber: 0, message: "ملف الإكسل لا يحتوي على أوراق عمل." }], warnings: [] };

  const errors: RowError[] = [];
  const warnings: string[] = [];
  const found = findHeaderRow(ws);
  if (!found) {
    const missing = TEMPLATE_COLUMNS.filter((c) => c.required).map((c) => c.header);
    errors.push({ rowNumber: 1, message: `الأعمدة المطلوبة مفقودة: ${missing.join("، ")}` });
    return { rows: [], errors, warnings };
  }

  const { headerRowNumber, indexByHeader } = found;
  const rows: ParsedRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowNumber) return;
    const get = (header: string) => {
      const idx = indexByHeader.get(header);
      if (idx === undefined) return "";
      return cellText(row.getCell(idx + 1).value);
    };
    const rawDate = (() => {
      const idx = indexByHeader.get("التاريخ");
      return idx === undefined ? "" : row.getCell(idx + 1).value;
    })();

    const parsed: ParsedRow = {
      rowNumber,
      lineNumber: get("م"),
      permitNumber: get("أمر الصرف"),
      sector: get("القطاع"),
      project: get("المشروع"),
      itemName: get("اسم الصنف"),
      itemCode: get("كود الصنف"),
      unit: get("الوحدة"),
      quantity: get("الكمية"),
      equipmentCode: get("كود المعدة"),
      itemNotes: get("ملاحظات"),
      permitDate: parseDateValue(rawDate) || get("التاريخ"),
      recorder: get("مسجل الطلب"),
    };
    const allEmpty = Object.entries(parsed).every(([k, v]) => k === "rowNumber" || String(v).trim() === "");
    if (allEmpty) return;
    const lineLabel = parsed.lineNumber.replace(/\u0640/g, "").trim();
    if (parsed.lineNumber === "مثال" || lineLabel === "الإجمالي" || lineLabel === "الاجمالي" || lineLabel === "المجموع") return;
    rows.push(parsed);
  });

  return { rows, errors, warnings };
}

export async function buildImportPreview(buffer: Buffer, fileName: string, operationId: string): Promise<ImportPreview> {
  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");
  const { rows, errors, warnings } = await parseWorkbook(buffer);
  const preview: ImportPreview = {
    operationId, templateVersion: TEMPLATE_VERSION, fileName, fileHash,
    totalRows: rows.length, validPermitCount: 0, invalidRowCount: 0, errors: [...errors], validPermits: [], warnings: [...warnings],
  };
  if (errors.length) return preview;

  const rowErrors = new Map<number, RowError[]>();
  const addErr = (rowNumber: number, field: string, message: string) => {
    const arr = rowErrors.get(rowNumber) ?? [];
    arr.push({ rowNumber, field, message });
    rowErrors.set(rowNumber, arr);
  };

  const groupKeyOf = (r: ParsedRow) => JSON.stringify([r.permitNumber, r.permitDate, r.project, r.sector, r.recorder]);
  const groups = new Map<string, ParsedRow[]>();
  rows.forEach((r) => {
    const key = groupKeyOf(r);
    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
  });

  const seenRows = new Map<string, number>();
  for (const r of rows) {
    const signature = JSON.stringify([groupKeyOf(r), r.itemName, r.itemCode, r.quantity, r.unit, r.equipmentCode, r.itemNotes]);
    const previousRow = seenRows.get(signature);
    if (previousRow !== undefined) preview.warnings.push(`الصف ${r.rowNumber}: مطابق للصف ${previousRow}؛ سيتم استيراده كما هو.`);
    else seenRows.set(signature, r.rowNumber);

    if (!r.permitNumber) addErr(r.rowNumber, "أمر الصرف", "رقم أمر الصرف مطلوب.");
    if (!isValidIsoDate(r.permitDate)) addErr(r.rowNumber, "التاريخ", "التاريخ غير صالح. استخدم YYYY-MM-DD.");
    if (!r.project) addErr(r.rowNumber, "المشروع", "المشروع مطلوب.");
    if (!r.itemName) addErr(r.rowNumber, "اسم الصنف", "اسم الصنف مطلوب.");
    if (r.quantity) {
      const n = Number(r.quantity);
      if (!Number.isFinite(n) || n < 0) addErr(r.rowNumber, "الكمية", "الكمية يجب أن تكون رقمًا موجبًا أو صفرًا.");
    }
  }

  for (const errs of rowErrors.values()) preview.errors.push(...errs);
  for (const groupRows of groups.values()) {
    if (groupRows.some((r) => rowErrors.has(r.rowNumber))) preview.invalidRowCount += groupRows.length;
  }

  for (const [key, groupRows] of groups) {
    if (groupRows.some((r) => rowErrors.has(r.rowNumber))) continue;
    const first = groupRows[0];
    if (!first) continue;
    preview.validPermits.push({
      groupKey: key,
      permitNumber: first.permitNumber,
      permitDate: first.permitDate,
      projectText: first.project,
      sectorText: first.sector || null,
      requestingEntityText: null,
      recorderText: first.recorder || null,
      notes: null,
      items: groupRows.map((r) => ({
        itemName: r.itemName,
        itemCode: r.itemCode || null,
        quantity: r.quantity ? Number(r.quantity) : null,
        unitText: r.unit || null,
        equipmentCode: r.equipmentCode || null,
        notes: r.itemNotes || null,
        sourceRows: [r.rowNumber],
      })),
      sourceRows: groupRows.map((r) => r.rowNumber),
    });
  }
  preview.validPermitCount = preview.validPermits.length;
  preview.warnings = Array.from(new Set(preview.warnings)).slice(0, 50);
  return preview;
}

export type ImportMode = "cancel" | "import_valid";

export interface CommitResult {
  operationId: string;
  status: "committed" | "cancelled" | "failed";
  totalRows: number;
  validPermitCount: number;
  invalidRowCount: number;
  acceptedPermitCount: number;
  rejectedRowCount: number;
  errors: RowError[];
  createdPermitIds: string[];
}

export async function recordImportOperation(client: any, data: {
  operationId: string; userId: string; deviceId?: string | null; fileName?: string | null; fileHash?: string | null;
  templateVersion?: string | null; status: string; totalRows: number; validRows: number; invalidRows: number;
  acceptedRows: number; rejectedRows: number; summary?: any; errorMessage?: string | null; completed?: boolean;
}) {
  await client.query(
    `INSERT INTO import_operations
      (operation_id, user_id, device_id, source, file_name, file_hash, template_version, status, total_rows, valid_rows, invalid_rows, accepted_rows, rejected_rows, summary, error_message, completed_at, updated_at)
     VALUES ($1,$2,$3,'excel',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,CASE WHEN $15 THEN NOW() ELSE NULL END,NOW())
     ON CONFLICT (operation_id) DO UPDATE SET
      status=EXCLUDED.status, total_rows=EXCLUDED.total_rows, valid_rows=EXCLUDED.valid_rows, invalid_rows=EXCLUDED.invalid_rows,
      accepted_rows=EXCLUDED.accepted_rows, rejected_rows=EXCLUDED.rejected_rows, summary=EXCLUDED.summary, error_message=EXCLUDED.error_message,
      completed_at=CASE WHEN $15 THEN NOW() ELSE import_operations.completed_at END, updated_at=NOW()
     WHERE import_operations.status <> 'committed'`,
    [data.operationId, data.userId, data.deviceId ?? null, data.fileName ?? null, data.fileHash ?? null, data.templateVersion ?? null, data.status,
     data.totalRows, data.validRows, data.invalidRows, data.acceptedRows, data.rejectedRows, JSON.stringify(data.summary ?? {}), data.errorMessage ?? null, Boolean(data.completed)]
  );
}

export async function commitImport(buffer: Buffer, fileName: string, operationId: string, mode: ImportMode, userId: string, deviceId?: string | null): Promise<CommitResult> {
  const preview = await buildImportPreview(buffer, fileName, operationId);
  if (mode === "cancel") {
    await withTransaction(async (client) => {
      await recordImportOperation(client, { operationId, userId, deviceId, fileName, fileHash: preview.fileHash, templateVersion: preview.templateVersion, status: "cancelled", totalRows: preview.totalRows, validRows: preview.validPermitCount, invalidRows: preview.invalidRowCount, acceptedRows: 0, rejectedRows: preview.totalRows, summary: { errors: preview.errors.slice(0,100), warnings: preview.warnings }, completed: true });
      await writeAuditLogWithClient(client, { userId, deviceId: deviceId ?? null, action: "import.cancelled", entityType: "import_operation", entityId: operationId, metadata: { operationId, fileName, totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount } });
    });
    return { operationId, status: "cancelled", totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: 0, rejectedRowCount: preview.totalRows, errors: preview.errors, createdPermitIds: [] };
  }

  if (preview.errors.length > 0 && preview.validPermits.length === 0) {
    await withTransaction(async (client) => {
      await recordImportOperation(client, { operationId, userId, deviceId, fileName, fileHash: preview.fileHash, templateVersion: preview.templateVersion, status: "failed", totalRows: preview.totalRows, validRows: 0, invalidRows: preview.invalidRowCount, acceptedRows: 0, rejectedRows: preview.totalRows, summary: { errors: preview.errors.slice(0,100), warnings: preview.warnings }, errorMessage: "لا توجد صفوف صالحة للاستيراد", completed: true });
      await writeAuditLogWithClient(client, { userId, deviceId: deviceId ?? null, action: "import.failed", entityType: "import_operation", entityId: operationId, metadata: { operationId, fileName, totalRows: preview.totalRows, invalidRowCount: preview.invalidRowCount } });
    });
    return { operationId, status: "failed", totalRows: preview.totalRows, validPermitCount: 0, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: 0, rejectedRowCount: preview.totalRows, errors: preview.errors, createdPermitIds: [] };
  }

  const createdPermitIds: string[] = [];
  await withTransaction(async (client) => {
    const claim = await client.query(
      `INSERT INTO import_operations
        (operation_id, user_id, device_id, source, file_name, file_hash, template_version, status, total_rows, valid_rows, invalid_rows, accepted_rows, rejected_rows, summary, error_message, started_at, completed_at, created_at, updated_at)
       VALUES ($1,$2,$3,'excel',$4,$5,$6,'started',$7,$8,$9,0,$10,$11::jsonb,NULL,NOW(),NULL,NOW(),NOW())
       ON CONFLICT (operation_id) DO NOTHING
       RETURNING operation_id`,
      [operationId, userId, deviceId ?? null, fileName, preview.fileHash, preview.templateVersion, preview.totalRows, preview.validPermitCount, preview.invalidRowCount, preview.invalidRowCount, JSON.stringify({ warnings: preview.warnings })],
    );
    if (claim.rows.length === 0) {
      const existing = await client.query("SELECT status FROM import_operations WHERE operation_id=$1 FOR UPDATE", [operationId]);
      if (existing.rows[0]?.status === "committed") {
        throw Object.assign(new Error("DUPLICATE_IMPORT"), { code: "DUPLICATE_IMPORT" });
      }
      throw Object.assign(new Error("DUPLICATE_IMPORT"), { code: "DUPLICATE_IMPORT" });
    }

    await writeAuditLogWithClient(client, { userId, deviceId: deviceId ?? null, action: "import.started", entityType: "import_operation", entityId: operationId, metadata: { operationId, fileName, fileHash: preview.fileHash, totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount } });

    for (const p of preview.validPermits) {
      const permitRes = await client.query(
        `INSERT INTO disbursement_permits
          (permit_number, permit_date, project_id, sector_id, requesting_entity_id,
           project_text, sector_text, requesting_entity_text, notes,
           created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id, version)
         VALUES ($1,$2,NULL,NULL,NULL,$3,$4,$5,$6,$7,$7,$8,$8,1) RETURNING id`,
        [p.permitNumber, p.permitDate, p.projectText, p.sectorText, p.requestingEntityText, p.notes, userId, deviceId ?? null]
      );
      const permitId = permitRes.rows[0].id as string;
      for (let i = 0; i < p.items.length; i++) {
        const it = p.items[i]!;
        await client.query(
          `INSERT INTO disbursement_items (permit_id, line_number, item_name, item_code, quantity, unit_id, unit_text, equipment_code, notes)
           VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8)`,
          [permitId, i + 1, it.itemName, it.itemCode, it.quantity, it.unitText, it.equipmentCode, it.notes]
        );
      }
      createdPermitIds.push(permitId);
      await writeAuditLogWithClient(client, { userId, deviceId: deviceId ?? null, action: "permit.created", entityType: "disbursement_permit", entityId: permitId, metadata: { source: "excel_import", operationId, groupKey: p.groupKey } });
    }

    await recordImportOperation(client, { operationId, userId, deviceId, fileName, fileHash: preview.fileHash, templateVersion: preview.templateVersion, status: "committed", totalRows: preview.totalRows, validRows: preview.validPermitCount, invalidRows: preview.invalidRowCount, acceptedRows: preview.validPermits.length, rejectedRows: preview.invalidRowCount, summary: { errors: preview.errors.slice(0,100), warnings: preview.warnings, createdPermitIds }, completed: true });
    await writeAuditLogWithClient(client, { userId, deviceId: deviceId ?? null, action: "import.committed", entityType: "import_operation", entityId: operationId, metadata: { operationId, fileName, totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: preview.validPermits.length, createdPermitIds } });
  });

  invalidatePermitTextValues(userId);
  return { operationId, status: "committed", totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: preview.validPermits.length, rejectedRowCount: preview.invalidRowCount, errors: preview.errors, createdPermitIds };
}

export async function listImportHistory(userId: string, limit = 50, offset = 0) {
  const lim = Math.min(Math.max(limit, 1), 200);
  const off = Math.max(offset, 0);
  const count = await query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM import_operations WHERE user_id = $1",
    [userId],
  );
  const res = await query<any>(
    `SELECT io.*, u.display_name AS user_display_name
     FROM import_operations io
     LEFT JOIN users u ON u.id = io.user_id
     WHERE io.user_id = $1
     ORDER BY io.created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, lim, off]
  );
  return { total: Number(count.rows[0]?.count ?? 0), data: res.rows };
}

function safeCellText(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) return "'" + str;
  return str;
}

export interface ExportResult {
  buffer: Buffer;
  permitIds: string[];
  exportedCount: number;
  deletedCount: number;
}

export interface ExportFilters {
  projectId?: string;
  projectText?: string;
  sectorId?: string;
  requestingEntityId?: string;
  sectorText?: string;
  requestingEntityText?: string;
  dateFrom?: string;
  dateTo?: string;
  permitIds?: string[];
  includeDeleted?: boolean;
  archiveMode?: boolean;
}

export async function buildExportWorkbook(filters: ExportFilters, userId: string): Promise<ExportResult> {
  const where: string[] = [];
  const params: unknown[] = [userId];
  where.push(`p.created_by_user_id = $1`);
  if (!filters.includeDeleted) where.push("p.deleted_at IS NULL");
  if (filters.projectId) { params.push(filters.projectId); where.push(`p.project_id = $${params.length}`); }
  if (filters.projectText) { params.push(`%${filters.projectText}%`); where.push(`COALESCE(p.project_text, (SELECT pr.name FROM projects pr WHERE pr.id = p.project_id)) ILIKE $${params.length}`); }
  if (filters.sectorId) { params.push(filters.sectorId); where.push(`p.sector_id = $${params.length}`); }
  if (filters.requestingEntityId) { params.push(filters.requestingEntityId); where.push(`p.requesting_entity_id = $${params.length}`); }
  if (filters.sectorText) {
    params.push(`%${filters.sectorText}%`);
    where.push(`COALESCE(p.sector_text, (SELECT s.name FROM sectors s WHERE s.id = p.sector_id)) ILIKE $${params.length}`);
  }
  if (filters.requestingEntityText) {
    params.push(`%${filters.requestingEntityText}%`);
    where.push(`COALESCE(p.requesting_entity_text, (SELECT re.name FROM requesting_entities re WHERE re.id = p.requesting_entity_id)) ILIKE $${params.length}`);
  }
  if (filters.dateFrom) { params.push(filters.dateFrom); where.push(`p.permit_date >= $${params.length}`); }
  if (filters.dateTo) { params.push(filters.dateTo); where.push(`p.permit_date <= $${params.length}`); }
  if (filters.permitIds && filters.permitIds.length) { params.push(filters.permitIds); where.push(`p.id = ANY($${params.length}::uuid[])`); }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const res = await query<any>(
    `SELECT p.id, p.permit_number, p.permit_date::text AS permit_date,
            COALESCE(p.project_text, pr.name) AS project_name,
            COALESCE(p.sector_text, s.name) AS sector_name,
            u.display_name AS creator_display_name,
            i.line_number, i.item_name, i.item_code,
            i.quantity::float AS quantity,
            COALESCE(i.unit_text, un.name) AS unit_name, i.unit_text,
            i.equipment_code, i.notes AS item_notes
     FROM disbursement_permits p
     LEFT JOIN projects pr ON pr.id = p.project_id
     LEFT JOIN sectors s ON s.id = p.sector_id
     JOIN users u ON u.id = p.created_by_user_id
     LEFT JOIN disbursement_items i ON i.permit_id = p.id
     LEFT JOIN units un ON un.id = i.unit_id
     ${whereSql}
     ORDER BY p.permit_date DESC, p.created_at DESC, i.line_number ASC
     LIMIT 10000`,
    params
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = "Disbursement System";
  const ws = wb.addWorksheet("أذونات_الصرف", { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: "م", key: "lineNumber", width: 10 },
    { header: "أمر الصرف", key: "permitNumber", width: 16 },
    { header: "القطاع", key: "sector", width: 20 },
    { header: "المشروع", key: "project", width: 24 },
    { header: "اسم الصنف", key: "itemName", width: 28 },
    { header: "كود الصنف", key: "itemCode", width: 16 },
    { header: "الوحدة", key: "unit", width: 14 },
    { header: "الكمية", key: "quantity", width: 12 },
    { header: "كود المعدة", key: "equipmentCode", width: 16 },
    { header: "ملاحظات", key: "itemNotes", width: 28 },
    { header: "التاريخ", key: "permitDate", width: 14 },
    { header: "مسجل الطلب", key: "recorder", width: 20 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };

  let lineNumber = 0;
  for (const r of res.rows) {
    lineNumber += 1;
    ws.addRow({
      lineNumber,
      permitNumber: safeCellText(r.permit_number),
      sector: safeCellText(r.sector_name),
      project: safeCellText(r.project_name),
      itemName: safeCellText(r.item_name),
      itemCode: safeCellText(r.item_code),
      unit: safeCellText(r.unit_name ?? r.unit_text),
      quantity: r.quantity === null || r.quantity === undefined ? null : Number(r.quantity),
      equipmentCode: safeCellText(r.equipment_code),
      itemNotes: safeCellText(r.item_notes),
      permitDate: safeCellText(r.permit_date),
      recorder: safeCellText(r.creator_display_name),
    });
  }
  const buf = await wb.xlsx.writeBuffer();

  const exportedPermitIds = res.rows.map((r: any) => r.id);
  const exportedCount = exportedPermitIds.length;

  let deletedCount = 0;
  if (filters.archiveMode && exportedPermitIds.length > 0) {
    // Delete items first (foreign key dependency), then permits — hard delete to free DB space
    await query<any>(
      `DELETE FROM disbursement_items WHERE permit_id = ANY($1::uuid[])`,
      [exportedPermitIds]
    );
    const delRes = await query<any>(
      `DELETE FROM disbursement_permits
       WHERE id = ANY($1::uuid[])
       RETURNING id`,
      [exportedPermitIds]
    );
    deletedCount = Number(delRes.rowCount ?? 0);
  }

  return {
    buffer: Buffer.from(buf),
    permitIds: exportedPermitIds,
    exportedCount,
    deletedCount,
  };
}
