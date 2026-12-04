import ExcelJS from "exceljs";
import crypto from "node:crypto";
import { query, withTransaction } from "@disbursement/database";
import { writeAuditLogWithClient } from "../repositories/audit.repository";
import { invalidatePermitTextValues } from "./permit-text-cache";

export const TEMPLATE_VERSION = "v1";
export const TEMPLATE_SHEET = "بيانات_الأصناف";
export const TEMPLATE_COLUMNS = [
  { key: "groupKey", header: "مفتاح_المجموعة", width: 18, required: true, note: "مطلوب. أي قيمة مشتركة تجمع أصناف نفس الإذن." },
  { key: "permitNumber", header: "رقم_الإذن", width: 16, required: true, note: "مطلوب. رقم الإذن الورقي كما هو." },
  { key: "permitDate", header: "تاريخ_الإذن", width: 14, required: true, note: "مطلوب. بصيغة YYYY-MM-DD." },
  { key: "project", header: "المشروع", width: 24, required: true, note: "مطلوب. يجب أن يطابق مشروعًا نشطًا مسجلًا." },
  { key: "sector", header: "القطاع", width: 20, required: false, note: "اختياري. يجب أن يطابق قطاعًا نشطًا مسجلًا عند تعبئته." },
  { key: "requestingEntity", header: "جهة_الطالب", width: 24, required: true, note: "مطلوب. يجب أن يطابق جهة طالبة نشطة مسجلة." },
  { key: "permitNotes", header: "ملاحظات_الإذن", width: 28, required: false, note: "اختياري." },
  { key: "itemName", header: "اسم_الصنف", width: 28, required: true, note: "مطلوب." },
  { key: "quantity", header: "الكمية", width: 12, required: false, note: "اختياري. رقم موجب أو صفر." },
  { key: "unit", header: "الوحدة", width: 14, required: false, note: "اختياري. يجب أن يطابق وحدة نشطة مسجلة عند تعبئته." },
  { key: "itemNotes", header: "ملاحظات_الصنف", width: 28, required: false, note: "اختياري." },
] as const;

type ColKey = typeof TEMPLATE_COLUMNS[number]["key"];

export interface ParsedRow {
  rowNumber: number;
  groupKey: string;
  permitNumber: string;
  permitDate: string;
  project: string;
  sector: string;
  requestingEntity: string;
  permitNotes: string;
  itemName: string;
  quantity: string;
  unit: string;
  itemNotes: string;
}

export interface RowError { rowNumber: number; field?: string; message: string; }
export interface ValidPermit {
  groupKey: string;
  permitNumber: string;
  permitDate: string;
  projectId: string;
  projectName: string;
  sectorId: string | null;
  sectorName: string | null;
  requestingEntityId: string;
  requestingEntityName: string;
  notes: string | null;
  items: Array<{ itemName: string; quantity: number | null; unitId: string | null; unitName: string | null; notes: string | null; sourceRows: number[] }>;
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
  // Excel serial?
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

  // instructions row as comment-like second sheet
  const info = wb.addWorksheet("تعليمات", { views: [{ rightToLeft: true }] });
  info.columns = [{ header: "البند", key: "k", width: 28 }, { header: "التفاصيل", key: "v", width: 80 }];
  info.getRow(1).font = { bold: true };
  [
    ["إصدار القالب", TEMPLATE_VERSION],
    ["الغرض", "استيراد أذونات الصرف وأصنافها. كل صف يمثل صنفًا واحدًا ضمن إذن."],
    ["تجميع الأصناف", "استخدم نفس مفتاح_المجموعة لكل الأصناف التابعة لنفس الإذن."],
    ["رقم الإذن الورقي", "يمكن تكرار رقم_الإذن بين أذونات مختلفة؛ المعرف الداخلي للنظام هو UUID."],
    ["الحقول المطلوبة", "مفتاح_المجموعة، رقم_الإذن، تاريخ_الإذن، المشروع، جهة_الطالب، اسم_الصنف."],
    ["الحقول الاختيارية", "القطاع، ملاحظات_الإذن، الكمية، الوحدة، ملاحظات_الصنف."],
    ["المراجع", "المشروع/القطاع/جهة_الطالب/الوحدة يجب أن تطابق بيانات مرجعية نشطة مسجلة. لن يتم إنشاء مراجع جديدة تلقائيًا."],
    ["التاريخ", "استخدم YYYY-MM-DD."],
    ["صف المثال", "الصف الثاني في ورقة بيانات_الأصناف مثال توضيحي ويمكن حذفه قبل الاستيراد."],
  ].forEach((r) => info.addRow({ k: r[0], v: r[1] }));

  ws.addRow({
    groupKey: "G-001",
    permitNumber: "1001",
    permitDate: "2026-11-01",
    project: "اسم المشروع المسجل",
    sector: "اسم القطاع المسجل",
    requestingEntity: "جهة الطالب المسجلة",
    permitNotes: "ملاحظة اختيارية",
    itemName: "اسم الصنف",
    quantity: 2,
    unit: "اسم الوحدة المسجلة",
    itemNotes: "ملاحظة صنف",
  });
  ws.addRow({
    groupKey: "G-001",
    permitNumber: "1001",
    permitDate: "2026-11-01",
    project: "اسم المشروع المسجل",
    sector: "اسم القطاع المسجل",
    requestingEntity: "جهة الطالب المسجلة",
    permitNotes: "ملاحظة اختيارية",
    itemName: "صنف آخر لنفس الإذن",
    quantity: 1,
    unit: "اسم الوحدة المسجلة",
    itemNotes: "",
  });

  ws.eachRow((row, rowNumber) => {
    row.alignment = { vertical: "top", horizontal: "right", wrapText: true };
    if (rowNumber === 2 || rowNumber === 3) {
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

  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => { headers[colNumber - 1] = normalizeHeader(cell.value); });
  const indexByHeader = new Map<string, number>();
  headers.forEach((h, i) => { if (h) indexByHeader.set(h, i); });

  const missing = TEMPLATE_COLUMNS.filter((c) => c.required && !indexByHeader.has(c.header)).map((c) => c.header);
  const errors: RowError[] = [];
  if (missing.length) {
    errors.push({ rowNumber: 1, message: `الأعمدة المطلوبة مفقودة: ${missing.join("، ")}` });
  }
  const warnings: string[] = [];
  if (!indexByHeader.has("مفتاح_المجموعة")) warnings.push("عمود مفتاح_المجموعة غير موجود؛ سيتم التجميع تلقائيًا حسب بيانات رأس الإذن، وقد يدمج ذلك أذونات متشابهة عن غير قصد.");

  const rows: ParsedRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (header: string) => {
      const idx = indexByHeader.get(header);
      if (idx === undefined) return "";
      return cellText(row.getCell(idx + 1).value);
    };
    const rawDate = (() => { const idx = indexByHeader.get("تاريخ_الإذن"); return idx === undefined ? "" : row.getCell(idx + 1).value; })();

    const parsed: ParsedRow = {
      rowNumber,
      groupKey: get("مفتاح_المجموعة"),
      permitNumber: get("رقم_الإذن"),
      permitDate: parseDateValue(rawDate) || get("تاريخ_الإذن"),
      project: get("المشروع"),
      sector: get("القطاع"),
      requestingEntity: get("جهة_الطالب"),
      permitNotes: get("ملاحظات_الإذن"),
      itemName: get("اسم_الصنف"),
      quantity: get("الكمية"),
      unit: get("الوحدة"),
      itemNotes: get("ملاحظات_الصنف"),
    };
    const allEmpty = Object.entries(parsed).every(([k, v]) => k === "rowNumber" || String(v).trim() === "");
    if (allEmpty) return;
    // skip obvious example rows
    if (parsed.groupKey === "G-001" && parsed.project === "اسم المشروع المسجل") return;
    rows.push(parsed);
  });

  return { rows, errors, warnings };
}

async function loadActiveReferenceMap(table: "projects" | "sectors" | "requesting_entities" | "units") {
  const res = await query<{ id: string; name: string }>(`SELECT id, name FROM ${table} WHERE deleted_at IS NULL AND is_active = TRUE`);
  const map = new Map<string, { id: string; name: string }>();
  for (const r of res.rows) map.set(r.name.trim().toLowerCase(), r);
  return map;
}

export async function buildImportPreview(buffer: Buffer, fileName: string, operationId: string): Promise<ImportPreview> {
  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");
  const { rows, errors, warnings } = await parseWorkbook(buffer);
  const preview: ImportPreview = {
    operationId, templateVersion: TEMPLATE_VERSION, fileName, fileHash,
    totalRows: rows.length, validPermitCount: 0, invalidRowCount: 0, errors: [...errors], validPermits: [], warnings: [...warnings],
  };
  if (errors.length) return preview;

  const [projects, sectors, entities, units] = await Promise.all([
    loadActiveReferenceMap("projects"),
    loadActiveReferenceMap("sectors"),
    loadActiveReferenceMap("requesting_entities"),
    loadActiveReferenceMap("units"),
  ]);

  const rowErrors = new Map<number, RowError[]>();
  const addErr = (rowNumber: number, field: string, message: string) => {
    const arr = rowErrors.get(rowNumber) ?? [];
    arr.push({ rowNumber, field, message });
    rowErrors.set(rowNumber, arr);
  };

  const groups = new Map<string, ParsedRow[]>();
  rows.forEach((r, idx) => {
    const key = r.groupKey?.trim() || `__auto__:${r.permitNumber}|${r.permitDate}|${r.project}|${r.sector}|${r.requestingEntity}|${r.permitNotes}`;
    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
    if (!r.groupKey?.trim()) warnings.push(`الصف ${r.rowNumber}: مفتاح_المجموعة فارغ؛ تم التجميع تلقائيًا.`);
  });

  const seenRows = new Map<string, number>();
  for (const r of rows) {
    const signature = JSON.stringify([r.groupKey, r.permitNumber, r.permitDate, r.project, r.sector, r.requestingEntity, r.permitNotes, r.itemName, r.quantity, r.unit, r.itemNotes]);
    const previousRow = seenRows.get(signature);
    if (previousRow !== undefined) addErr(r.rowNumber, "صف مكرر", `صف مكرر تمامًا للصف ${previousRow}.`);
    else seenRows.set(signature, r.rowNumber);

    if (!r.permitNumber) addErr(r.rowNumber, "رقم_الإذن", "رقم الإذن مطلوب.");
    if (!isValidIsoDate(r.permitDate)) addErr(r.rowNumber, "تاريخ_الإذن", "تاريخ الإذن غير صالح. استخدم YYYY-MM-DD.");
    if (!r.project) addErr(r.rowNumber, "المشروع", "المشروع مطلوب.");
    if (!r.requestingEntity) addErr(r.rowNumber, "جهة_الطالب", "جهة الطالب مطلوبة.");
    if (!r.itemName) addErr(r.rowNumber, "اسم_الصنف", "اسم الصنف مطلوب.");
    if (r.quantity) {
      const n = Number(r.quantity);
      if (!Number.isFinite(n) || n < 0) addErr(r.rowNumber, "الكمية", "الكمية يجب أن تكون رقمًا موجبًا أو صفرًا.");
    }
    if (r.project && !projects.get(r.project.trim().toLowerCase())) addErr(r.rowNumber, "المشروع", `المشروع غير معروف أو غير نشط: ${r.project}`);
    if (r.sector && !sectors.get(r.sector.trim().toLowerCase())) addErr(r.rowNumber, "القطاع", `القطاع غير معروف أو غير نشط: ${r.sector}`);
    if (r.requestingEntity && !entities.get(r.requestingEntity.trim().toLowerCase())) addErr(r.rowNumber, "جهة_الطالب", `جهة الطالب غير معروفة أو غير نشطة: ${r.requestingEntity}`);
    if (r.unit && !units.get(r.unit.trim().toLowerCase())) addErr(r.rowNumber, "الوحدة", `الوحدة غير معروفة أو غير نشطة: ${r.unit}`);
  }

  // group consistency checks
  for (const [key, groupRows] of groups) {
    const first = groupRows[0];
    if (!first) continue;
    const sameHeader = groupRows.every((r) => r.permitNumber === first.permitNumber && r.permitDate === first.permitDate && r.project === first.project && r.sector === first.sector && r.requestingEntity === first.requestingEntity && r.permitNotes === first.permitNotes);
    if (!sameHeader) {
      for (const r of groupRows) addErr(r.rowNumber, "مفتاح_المجموعة", `تعارض في بيانات رأس الإذن داخل المجموعة ${key}.`);
    }
  }

  for (const errs of rowErrors.values()) preview.errors.push(...errs);
  // A group with any invalid row is rejected as a whole, because one permit
  // cannot be partially imported. Count every source row in rejected groups.
  for (const groupRows of groups.values()) {
    if (groupRows.some((r) => rowErrors.has(r.rowNumber))) preview.invalidRowCount += groupRows.length;
  }

  // build valid permits from groups with no row errors
  for (const [key, groupRows] of groups) {
    if (groupRows.some((r) => rowErrors.has(r.rowNumber))) continue;
    const first = groupRows[0];
    if (!first) continue;
    const project = projects.get(first.project.trim().toLowerCase())!;
    const sector = first.sector ? sectors.get(first.sector.trim().toLowerCase())! : null;
    const entity = entities.get(first.requestingEntity.trim().toLowerCase())!;
    preview.validPermits.push({
      groupKey: key,
      permitNumber: first.permitNumber,
      permitDate: first.permitDate,
      projectId: project.id, projectName: project.name,
      sectorId: sector?.id ?? null, sectorName: sector?.name ?? null,
      requestingEntityId: entity.id, requestingEntityName: entity.name,
      notes: first.permitNotes || null,
      items: groupRows.map((r) => {
        const u = r.unit ? units.get(r.unit.trim().toLowerCase())! : null;
        return {
          itemName: r.itemName,
          quantity: r.quantity ? Number(r.quantity) : null,
          unitId: u?.id ?? null,
          unitName: u?.name ?? null,
          notes: r.itemNotes || null,
          sourceRows: [r.rowNumber],
        };
      }),
      sourceRows: groupRows.map((r) => r.rowNumber),
    });
  }
  preview.validPermitCount = preview.validPermits.length;
  // dedupe warnings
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
           sector_text, requesting_entity_text, notes,
           created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id, version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$10,1) RETURNING id`,
        [p.permitNumber, p.permitDate, p.projectId, p.sectorId, p.requestingEntityId, p.sectorName, p.requestingEntityName, p.notes, userId, deviceId ?? null]
      );
      const permitId = permitRes.rows[0].id as string;
      for (let i = 0; i < p.items.length; i++) {
        const it = p.items[i]!;
        await client.query(
          `INSERT INTO disbursement_items (permit_id, line_number, item_name, quantity, unit_id, unit_text, notes)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [permitId, i + 1, it.itemName, it.quantity, it.unitId, null, it.notes]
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
}

export async function buildExportWorkbook(filters: ExportFilters, userId: string): Promise<Buffer> {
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
    `SELECT p.id, p.permit_number, p.permit_date::text AS permit_date, p.notes,
            p.created_at, p.updated_at, p.version,
            COALESCE(p.project_text, pr.name) AS project_name,
            COALESCE(p.sector_text, s.name) AS sector_name,
            COALESCE(p.requesting_entity_text, re.name) AS requesting_entity_name,
            u.display_name AS creator_display_name,
            i.line_number, i.item_name, i.quantity::float AS quantity, COALESCE(i.unit_text, un.name) AS unit_name, i.unit_text, i.notes AS item_notes
     FROM disbursement_permits p
     LEFT JOIN projects pr ON pr.id = p.project_id
     LEFT JOIN sectors s ON s.id = p.sector_id
     LEFT JOIN requesting_entities re ON re.id = p.requesting_entity_id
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
    { header: "رقم_الإذن", key: "permitNumber", width: 16 },
    { header: "تاريخ_الإذن", key: "permitDate", width: 14 },
    { header: "المشروع", key: "project", width: 24 },
    { header: "القطاع", key: "sector", width: 20 },
    { header: "جهة_الطالب", key: "requestingEntity", width: 24 },
    { header: "ملاحظات_الإذن", key: "permitNotes", width: 28 },
    { header: "رقم_الصنف", key: "lineNumber", width: 10 },
    { header: "اسم_الصنف", key: "itemName", width: 28 },
    { header: "الكمية", key: "quantity", width: 12 },
    { header: "الوحدة", key: "unit", width: 14 },
    { header: "ملاحظات_الصنف", key: "itemNotes", width: 28 },
    { header: "المنشئ", key: "creator", width: 20 },
    { header: "تاريخ_الإنشاء", key: "createdAt", width: 20 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };

  for (const r of res.rows) {
    ws.addRow({
      permitNumber: safeCellText(r.permit_number),
      permitDate: safeCellText(r.permit_date),
      project: safeCellText(r.project_name),
      sector: safeCellText(r.sector_name),
      requestingEntity: safeCellText(r.requesting_entity_name),
      permitNotes: safeCellText(r.notes),
      lineNumber: r.line_number ?? null,
      itemName: safeCellText(r.item_name),
      quantity: r.quantity === null || r.quantity === undefined ? null : Number(r.quantity),
      unit: safeCellText(r.unit_name ?? r.unit_text),
      itemNotes: safeCellText(r.item_notes),
      creator: safeCellText(r.creator_display_name),
      createdAt: safeCellText(r.created_at ? new Date(r.created_at).toISOString() : null),
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
