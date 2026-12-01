import ExcelJS from "exceljs";
import crypto from "node:crypto";
import type { SqliteDb } from "./index";
import { nextLocalSeq } from "./outbox";

export const TEMPLATE_VERSION = "v1";
export const TEMPLATE_SHEET = "بيانات_الأصناف";
export const TEMPLATE_COLUMNS = [
  { key: "groupKey", header: "مفتاح_المجموعة", width: 18, required: true },
  { key: "permitNumber", header: "رقم_الإذن", width: 16, required: true },
  { key: "permitDate", header: "تاريخ_الإذن", width: 14, required: true },
  { key: "project", header: "المشروع", width: 24, required: true },
  { key: "sector", header: "القطاع", width: 20, required: false },
  { key: "requestingEntity", header: "جهة_الطالب", width: 24, required: true },
  { key: "permitNotes", header: "ملاحظات_الإذن", width: 28, required: false },
  { key: "itemName", header: "اسم_الصنف", width: 28, required: true },
  { key: "quantity", header: "الكمية", width: 12, required: false },
  { key: "unit", header: "الوحدة", width: 14, required: false },
  { key: "itemNotes", header: "ملاحظات_الصنف", width: 28, required: false },
] as const;

export interface RowError { rowNumber: number; field?: string; message: string; }
interface ParsedRow {
  rowNumber: number; groupKey: string; permitNumber: string; permitDate: string; project: string;
  sector: string; requestingEntity: string; permitNotes: string; itemName: string; quantity: string; unit: string; itemNotes: string;
}
export interface ValidPermit {
  groupKey: string; permitNumber: string; permitDate: string;
  projectId: string; projectName: string; sectorId: string | null; sectorName: string | null;
  requestingEntityId: string; requestingEntityName: string; notes: string | null;
  items: Array<{ itemName: string; quantity: number | null; unitId: string | null; unitName: string | null; notes: string | null; sourceRows: number[] }>;
  sourceRows: number[];
}
export interface ImportPreview {
  operationId: string; templateVersion: string; fileName: string; fileHash: string;
  totalRows: number; validPermitCount: number; invalidRowCount: number;
  errors: RowError[]; validPermits: ValidPermit[]; warnings: string[];
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && v && "text" in (v as any)) return String((v as any).text ?? "").trim();
  if (typeof v === "object" && v && "result" in (v as any)) return String((v as any).result ?? "").trim();
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`;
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
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`;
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
  const ws = wb.addWorksheet(TEMPLATE_SHEET, { views: [{ rightToLeft: true }] });
  ws.columns = TEMPLATE_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
  const info = wb.addWorksheet("تعليمات", { views: [{ rightToLeft: true }] });
  info.columns = [{ header: "البند", key: "k", width: 28 }, { header: "التفاصيل", key: "v", width: 80 }];
  info.getRow(1).font = { bold: true };
  [["إصدار القالب", TEMPLATE_VERSION], ["تجميع الأصناف", "استخدم نفس مفتاح_المجموعة لكل الأصناف التابعة لنفس الإذن."], ["رقم الإذن الورقي", "يمكن تكرار رقم_الإذن بين أذونات مختلفة؛ المعرف الداخلي UUID."], ["المراجع", "المراجع يجب أن تطابق بيانات مرجعية نشطة مسجلة محليًا. لن يتم إنشاء مراجع جديدة تلقائيًا."], ["التاريخ", "YYYY-MM-DD"]].forEach((r) => info.addRow({ k: r[0], v: r[1] }));
  ws.addRow({ groupKey: "G-001", permitNumber: "1001", permitDate: "2026-11-01", project: "اسم المشروع المسجل", sector: "اسم القطاع المسجل", requestingEntity: "جهة الطالب المسجلة", permitNotes: "", itemName: "اسم الصنف", quantity: 1, unit: "اسم الوحدة المسجلة", itemNotes: "" });
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

function loadActiveRef(db: SqliteDb, table: string) {
  const rows = db.prepare(`SELECT id, name FROM ${table} WHERE deleted_at IS NULL AND is_active = 1`).all() as Array<{ id: string; name: string }>;
  const map = new Map<string, { id: string; name: string }>();
  for (const r of rows) map.set(String(r.name).trim().toLowerCase(), r);
  return map;
}

export async function buildLocalPreview(db: SqliteDb, buffer: Buffer, fileName: string, operationId: string): Promise<ImportPreview> {
  const fileHash = crypto.createHash("sha256").update(buffer).digest("hex");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.getWorksheet(TEMPLATE_SHEET) || wb.worksheets[0];
  if (!ws) return { operationId, templateVersion: TEMPLATE_VERSION, fileName, fileHash, totalRows: 0, validPermitCount: 0, invalidRowCount: 0, errors: [{ rowNumber: 0, message: "ملف الإكسل لا يحتوي على أوراق عمل." }], validPermits: [], warnings: [] };

  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => { headers[colNumber - 1] = cellText(cell.value); });
  const indexByHeader = new Map<string, number>();
  headers.forEach((h, i) => { if (h) indexByHeader.set(h, i); });
  const required = ["رقم_الإذن", "تاريخ_الإذن", "المشروع", "جهة_الطالب", "اسم_الصنف"];
  const missing = required.filter((h) => !indexByHeader.has(h));
  const errors: RowError[] = [];
  if (missing.length) errors.push({ rowNumber: 1, message: `الأعمدة المطلوبة مفقودة: ${missing.join("، ")}` });
  const warnings: string[] = [];

  const rows: ParsedRow[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (header: string) => { const idx = indexByHeader.get(header); return idx === undefined ? "" : cellText(row.getCell(idx + 1).value); };
    const rawDate = (() => { const idx = indexByHeader.get("تاريخ_الإذن"); return idx === undefined ? "" : row.getCell(idx + 1).value; })();
    const parsed: ParsedRow = { rowNumber, groupKey: get("مفتاح_المجموعة"), permitNumber: get("رقم_الإذن"), permitDate: parseDateValue(rawDate) || get("تاريخ_الإذن"), project: get("المشروع"), sector: get("القطاع"), requestingEntity: get("جهة_الطالب"), permitNotes: get("ملاحظات_الإذن"), itemName: get("اسم_الصنف"), quantity: get("الكمية"), unit: get("الوحدة"), itemNotes: get("ملاحظات_الصنف") };
    const allEmpty = Object.entries(parsed).every(([k, v]) => k === "rowNumber" || String(v).trim() === "");
    if (allEmpty) return;
    if (parsed.groupKey === "G-001" && parsed.project === "اسم المشروع المسجل") return;
    rows.push(parsed);
  });
  if (errors.length) return { operationId, templateVersion: TEMPLATE_VERSION, fileName, fileHash, totalRows: rows.length, validPermitCount: 0, invalidRowCount: 0, errors, validPermits: [], warnings };

  const projects = loadActiveRef(db, "cached_projects");
  const sectors = loadActiveRef(db, "cached_sectors");
  const entities = loadActiveRef(db, "cached_requesting_entities");
  const units = loadActiveRef(db, "cached_units");
  const rowErrors = new Map<number, RowError[]>();
  const addErr = (rowNumber: number, field: string, message: string) => { const arr = rowErrors.get(rowNumber) ?? []; arr.push({ rowNumber, field, message }); rowErrors.set(rowNumber, arr); };

  const groups = new Map<string, ParsedRow[]>();
  for (const r of rows) {
    const key = r.groupKey?.trim() || `__auto__:${r.permitNumber}|${r.permitDate}|${r.project}|${r.sector}|${r.requestingEntity}|${r.permitNotes}`;
    const arr = groups.get(key) ?? []; arr.push(r); groups.set(key, arr);
    if (!r.groupKey?.trim()) warnings.push(`الصف ${r.rowNumber}: مفتاح_المجموعة فارغ؛ تم التجميع تلقائيًا.`);
  }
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
    if (r.quantity) { const n = Number(r.quantity); if (!Number.isFinite(n) || n < 0) addErr(r.rowNumber, "الكمية", "الكمية يجب أن تكون رقمًا موجبًا أو صفرًا."); }
    if (r.project && !projects.get(r.project.trim().toLowerCase())) addErr(r.rowNumber, "المشروع", `المشروع غير معروف أو غير نشط محليًا: ${r.project}`);
    if (r.sector && !sectors.get(r.sector.trim().toLowerCase())) addErr(r.rowNumber, "القطاع", `القطاع غير معروف أو غير نشط محليًا: ${r.sector}`);
    if (r.requestingEntity && !entities.get(r.requestingEntity.trim().toLowerCase())) addErr(r.rowNumber, "جهة_الطالب", `جهة الطالب غير معروفة أو غير نشطة محليًا: ${r.requestingEntity}`);
    if (r.unit && !units.get(r.unit.trim().toLowerCase())) addErr(r.rowNumber, "الوحدة", `الوحدة غير معروفة أو غير نشطة محليًا: ${r.unit}`);
  }
  for (const [key, groupRows] of groups) {
    const first = groupRows[0];
    if (!first) continue;
    const sameHeader = groupRows.every((r) => r.permitNumber === first.permitNumber && r.permitDate === first.permitDate && r.project === first.project && r.sector === first.sector && r.requestingEntity === first.requestingEntity && r.permitNotes === first.permitNotes);
    if (!sameHeader) for (const r of groupRows) addErr(r.rowNumber, "مفتاح_المجموعة", `تعارض في بيانات رأس الإذن داخل المجموعة ${key}.`);
  }
  for (const errs of rowErrors.values()) errors.push(...errs);
  // Reject the whole group when any row is invalid; one permit cannot be partially imported.
  let invalidRowCount = 0;
  for (const groupRows of groups.values()) {
    if (groupRows.some((r) => rowErrors.has(r.rowNumber))) invalidRowCount += groupRows.length;
  }

  const validPermits: ValidPermit[] = [];
  for (const [key, groupRows] of groups) {
    if (groupRows.some((r) => rowErrors.has(r.rowNumber))) continue;
    const first = groupRows[0];
    if (!first) continue;
    const project = projects.get(first.project.trim().toLowerCase())!;
    const sector = first.sector ? sectors.get(first.sector.trim().toLowerCase())! : null;
    const entity = entities.get(first.requestingEntity.trim().toLowerCase())!;
    validPermits.push({
      groupKey: key, permitNumber: first.permitNumber, permitDate: first.permitDate,
      projectId: project.id, projectName: project.name, sectorId: sector?.id ?? null, sectorName: sector?.name ?? null,
      requestingEntityId: entity.id, requestingEntityName: entity.name, notes: first.permitNotes || null,
      items: groupRows.map((r) => { const u = r.unit ? units.get(r.unit.trim().toLowerCase())! : null; return { itemName: r.itemName, quantity: r.quantity ? Number(r.quantity) : null, unitId: u?.id ?? null, unitName: u?.name ?? null, notes: r.itemNotes || null, sourceRows: [r.rowNumber] }; }),
      sourceRows: groupRows.map((r) => r.rowNumber),
    });
  }
  return { operationId, templateVersion: TEMPLATE_VERSION, fileName, fileHash, totalRows: rows.length, validPermitCount: validPermits.length, invalidRowCount, errors, validPermits, warnings: Array.from(new Set(warnings)).slice(0, 50) };
}

export interface LocalCommitResult { operationId: string; status: "committed" | "cancelled" | "failed"; totalRows: number; validPermitCount: number; invalidRowCount: number; acceptedPermitCount: number; rejectedRowCount: number; errors: RowError[]; createdPermitIds: string[]; }

function writeLocalImportHistory(db: SqliteDb, entry: {
  operationId: string; status: string; fileName: string; totalRows: number; validPermitCount: number; invalidRowCount: number; acceptedPermitCount: number; rejectedRowCount: number; errorCount: number; userId: string;
}) {
  const value = JSON.stringify({ ...entry, local: true, createdAt: new Date().toISOString() });
  db.prepare(`INSERT INTO local_meta (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`).run(`import_history:${entry.operationId}`, value);
}

export async function commitLocalImport(db: SqliteDb, buffer: Buffer, fileName: string, operationId: string, mode: "cancel" | "import_valid", userId: string, deviceUuid: string, deviceDbId?: string | null): Promise<LocalCommitResult> {
  const preview = await buildLocalPreview(db, buffer, fileName, operationId);
  if (mode === "cancel") {
    writeLocalImportHistory(db, { operationId, status: "cancelled", fileName, totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: 0, rejectedRowCount: preview.totalRows, errorCount: preview.errors.length, userId });
    return { operationId, status: "cancelled", totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: 0, rejectedRowCount: preview.totalRows, errors: preview.errors, createdPermitIds: [] };
  }
  if (preview.errors.length > 0 && preview.validPermits.length === 0) {
    writeLocalImportHistory(db, { operationId, status: "failed", fileName, totalRows: preview.totalRows, validPermitCount: 0, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: 0, rejectedRowCount: preview.totalRows, errorCount: preview.errors.length, userId });
    return { operationId, status: "failed", totalRows: preview.totalRows, validPermitCount: 0, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: 0, rejectedRowCount: preview.totalRows, errors: preview.errors, createdPermitIds: [] };
  }

  const tx = db.transaction(() => {
    // duplicate protection in local meta table keyed by operationId
    const key = `import_duplicate:${operationId}`;
    const existing = db.prepare("SELECT value FROM local_meta WHERE key = ?").get(key) as { value: string } | undefined;
    if (existing?.value === "committed") throw Object.assign(new Error("DUPLICATE_IMPORT"), { code: "DUPLICATE_IMPORT" });

    const createdPermitIds: string[] = [];
    for (const p of preview.validPermits) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const items = p.items.map((it, i) => ({ id: crypto.randomUUID(), line_number: i + 1, item_name: it.itemName, quantity: it.quantity, unit_id: it.unitId, unit_text: null, notes: it.notes }));
      db.prepare(`INSERT INTO local_permits (id, permit_number, permit_date, project_id, sector_id, requesting_entity_id, notes, created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id, base_server_version, server_version, local_version, sync_state, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, 'pending_create', ?, ?)`).run(id, p.permitNumber, p.permitDate, p.projectId, p.sectorId, p.requestingEntityId, p.notes, userId, userId, deviceDbId ?? null, deviceDbId ?? null, now, now);
      const itemStmt = db.prepare(`INSERT INTO local_permit_items (id, permit_id, line_number, item_name, quantity, unit_id, unit_text, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`);
      for (const it of items) itemStmt.run(it.id, id, it.line_number, it.item_name, it.quantity, it.unit_id, it.unit_text, it.notes);
      const payload = { permitNumber: p.permitNumber, permitDate: p.permitDate, projectId: p.projectId, sectorId: p.sectorId, requestingEntityId: p.requestingEntityId, notes: p.notes, items: items.map((it) => ({ id: it.id, itemName: it.item_name, quantity: it.quantity, unitId: it.unit_id, unitText: it.unit_text, notes: it.notes })) };
      const opId = crypto.randomUUID();
      const idem = crypto.randomUUID();
      const seq = nextLocalSeq(db);
      db.prepare(`INSERT INTO outbox_operations (id, idempotency_key, device_uuid, user_id, entity_type, entity_id, operation_type, payload_json, base_server_version, local_seq, status, created_at) VALUES (?, ?, ?, ?, 'disbursement_permit', ?, 'create', ?, NULL, ?, 'pending', datetime('now'))`).run(opId, idem, deviceUuid, userId, id, JSON.stringify(payload), seq);
      createdPermitIds.push(id);
    }
    db.prepare(`INSERT INTO local_meta (key, value, updated_at) VALUES (?, 'committed', datetime('now')) ON CONFLICT(key) DO UPDATE SET value='committed', updated_at=datetime('now')`).run(key);
    writeLocalImportHistory(db, { operationId, status: "committed", fileName, totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: createdPermitIds.length, rejectedRowCount: preview.invalidRowCount, errorCount: preview.errors.length, userId });
    return createdPermitIds;
  });

  const createdPermitIds = tx();
  return { operationId, status: "committed", totalRows: preview.totalRows, validPermitCount: preview.validPermitCount, invalidRowCount: preview.invalidRowCount, acceptedPermitCount: createdPermitIds.length, rejectedRowCount: preview.invalidRowCount, errors: preview.errors, createdPermitIds };
}

export function listLocalImportHistory(db: SqliteDb, userId: string, limit = 20) {
  // Scan a bounded window then filter by user; import history is small/local.
  const rows = db.prepare("SELECT key, value, updated_at FROM local_meta WHERE key LIKE 'import_history:%' ORDER BY updated_at DESC LIMIT ?").all(500) as Array<{ key: string; value: string; updated_at: string }>;
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 200);
  const data = rows
    .map((r) => {
      const parsed = JSON.parse(r.value);
      return { parsed, key: r.key };
    })
    .filter(({ parsed }) => parsed.userId === userId)
    .slice(0, safeLimit)
    .map(({ parsed, key }) => ({
      id: key,
      operation_id: parsed.operationId,
      status: parsed.status,
      file_name: parsed.fileName,
      total_rows: parsed.totalRows,
      valid_rows: parsed.validPermitCount,
      invalid_rows: parsed.invalidRowCount,
      accepted_rows: parsed.acceptedPermitCount,
      rejected_rows: parsed.rejectedRowCount,
      created_at: parsed.createdAt,
      local: true,
    }));
  return { total: data.length, data };
}

export async function buildLocalExport(db: SqliteDb, userId: string, filters: any = {}): Promise<Buffer> {
  const where: string[] = ["p.created_by_user_id = ?"];
  const params: any[] = [userId];
  if (!filters.includeDeleted) where.push("p.deleted_at IS NULL");
  if (filters.projectId) { where.push("p.project_id = ?"); params.push(filters.projectId); }
  if (filters.sectorId) { where.push("p.sector_id = ?"); params.push(filters.sectorId); }
  if (filters.requestingEntityId) { where.push("p.requesting_entity_id = ?"); params.push(filters.requestingEntityId); }
  if (filters.dateFrom) { where.push("p.permit_date >= ?"); params.push(filters.dateFrom); }
  if (filters.dateTo) { where.push("p.permit_date <= ?"); params.push(filters.dateTo); }
  const whereSql = `WHERE ${where.join(" AND ")}`;
  const rows = db.prepare(`SELECT p.*, pr.name as project_name, s.name as sector_name, re.name as requesting_entity_name, cu.display_name as creator_display_name,
      i.line_number, i.item_name, i.quantity, u.name as unit_name, i.unit_text, i.notes as item_notes
    FROM local_permits p
    LEFT JOIN cached_projects pr ON pr.id=p.project_id
    LEFT JOIN cached_sectors s ON s.id=p.sector_id
    LEFT JOIN cached_requesting_entities re ON re.id=p.requesting_entity_id
    LEFT JOIN cached_users cu ON cu.id=p.created_by_user_id
    LEFT JOIN local_permit_items i ON i.permit_id=p.id
    LEFT JOIN cached_units u ON u.id=i.unit_id
    ${whereSql}
    ORDER BY p.permit_date DESC, p.created_at DESC, i.line_number ASC
    LIMIT 10000`).all(...params) as any[];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("أذونات_الصرف", { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: "رقم_الإذن", key: "permitNumber", width: 16 }, { header: "تاريخ_الإذن", key: "permitDate", width: 14 },
    { header: "المشروع", key: "project", width: 24 }, { header: "القطاع", key: "sector", width: 20 },
    { header: "جهة_الطالب", key: "requestingEntity", width: 24 }, { header: "ملاحظات_الإذن", key: "permitNotes", width: 28 },
    { header: "رقم_الصنف", key: "lineNumber", width: 10 }, { header: "اسم_الصنف", key: "itemName", width: 28 },
    { header: "الكمية", key: "quantity", width: 12 }, { header: "الوحدة", key: "unit", width: 14 },
    { header: "ملاحظات_الصنف", key: "itemNotes", width: 28 }, { header: "المنشئ", key: "creator", width: 20 },
    { header: "تاريخ_الإنشاء", key: "createdAt", width: 20 }, { header: "حالة_المزامنة", key: "syncState", width: 20 },
  ];
  ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
  const safe = (v: unknown) => { if (v === null || v === undefined) return null; if (typeof v === "number") return v; const s = String(v); return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; };
  for (const r of rows) {
    ws.addRow({ permitNumber: safe(r.permit_number), permitDate: safe(r.permit_date), project: safe(r.project_name), sector: safe(r.sector_name), requestingEntity: safe(r.requesting_entity_name), permitNotes: safe(r.notes), lineNumber: r.line_number ?? null, itemName: safe(r.item_name), quantity: r.quantity === null ? null : Number(r.quantity), unit: safe(r.unit_name ?? r.unit_text), itemNotes: safe(r.item_notes), creator: safe(r.creator_display_name), createdAt: safe(r.created_at), syncState: safe(r.sync_state) });
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
