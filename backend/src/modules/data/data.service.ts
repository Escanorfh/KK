import * as fs from "fs";
import * as path from "path";
import * as XLSX from "xlsx";
import type { WorkStatus, WorkType, Condition } from "@prisma/client";
import prisma from "../../config/prisma";
import { ManagersApiError } from "../../utils/managers";
import { ensureSectorLink } from "../sectors/sector.service";
import { withDbRetry } from "../../utils/db";
import {
  buildImportedSnapshot,
  createMasterIndex,
  deriveFilterHoursInterval,
  deriveFilterKmInterval,
  deriveOilHoursInterval,
  deriveOilKmInterval,
  detectDailyLogColumns,
  detectDailyLogEquipmentColumns,
  detectOilHoursIntervalColumn,
  detectOilKmIntervalColumn,
  detectOilLastChangeColumns,
  extractSheet2OilHours,
  extractTitleProjectSector,
  extractTitleDate,
  makeColFinder,
  matchProjectId,
  matchSectorId,
  normHeader as norm,
  oilCodeKey,
  type DailyLogSnapshot,
} from "./excelImport";
import { DAILYLOG_CSV_HEADERS, buildDailyLogExportRow, dailyLogRecordNo, fmtDateMdY } from "../dailylogs/dailylogExport";
import { isEngineOilPart, isOilFilterPart } from "../part-schedules/partSchedule.service";

function fail(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

export const IMPORT_ENTITIES = [
  "projects",
  "equipments",
  "dailylogs",
  "maintenance",
  "partschedules",
] as const;
export const EXPORT_ENTITIES = [...IMPORT_ENTITIES, "users"] as const;
export type Entity = (typeof EXPORT_ENTITIES)[number];

export function isEntity(v: string): v is Entity {
  return (EXPORT_ENTITIES as readonly string[]).includes(v);
}

const SHEET_NAMES: Record<Entity, string> = {
  projects: "المشاريع",
  equipments: "المعدات",
  dailylogs: "السجل اليومي",
  maintenance: "أوامر الشغل",
  partschedules: "مواعيد الأصناف",
  users: "المستخدمون",
};

const CONDITION_AR: Record<string, string> = { GOOD: "صالح", BROKEN: "عاطل", STOPPED: "متوقف" };
const STATUS_AR: Record<string, string> = {
  NEW: "جديد",
  IN_PROGRESS: "جاري صيانة",
  DONE: "تم الصيانة",
  WAITING_PARTS: "متوقف الصيانة",
};
const WORKTYPE_AR: Record<string, string> = { MAINTENANCE: "صيانة", REPAIR: "إصلاح" };

function str(v: unknown): string {
  return String(v ?? "").trim();
}

function numOrNull(v: unknown): number | null {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function serialToDate(n: number): Date {
  const ms = Math.round((n - 25569) * 86400 * 1000);
  return new Date(new Date(ms).toISOString().slice(0, 10) + "T00:00:00.000Z");
}

function parseDate(v: unknown): Date | null {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
  }
  if (typeof v === "number" && v > 30000 && v < 70000) return serialToDate(v);
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return null;
    const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (us) {
      let day = Number(us[1]);
      let month = Number(us[2]);
      const year = Number(us[3]) < 100 ? 2000 + Number(us[3]) : Number(us[3]);
      // الصيغة المعتمدة dd/mm/yyyy — لو التاني أكبر من 12 يبقى كان month-first
      if (month > 12 && day <= 12) {
        [day, month] = [month, day];
      }
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return new Date(Date.UTC(year, month - 1, day));
      }
      return null;
    }
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      return new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    }
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    }
  }
  return null;
}

function fmtDate(d: Date): string {
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${d.getUTCFullYear()}`;
}

function conditionOf(v: unknown): Condition | null {
  const s = str(v);
  if (!s) return null;
  if (s === "GOOD" || s.includes("صالح")) return "GOOD";
  if (s === "BROKEN" || s.includes("عاطل") || s.includes("عطل")) return "BROKEN";
  if (s === "STOPPED" || s.includes("متوقف")) return "STOPPED";
  return null;
}

function workStatusOf(v: unknown): WorkStatus | null {
  const s = str(v);
  if (!s) return null;
  if (s === "NEW" || s.includes("جديد")) return "NEW";
  if (s === "IN_PROGRESS" || s.includes("جاري")) return "IN_PROGRESS";
  if (s === "DONE" || s.includes("تم الصيانة") || s.includes("تم الصيانه")) return "DONE";
  if (s === "WAITING_PARTS" || s.includes("متوقف") || s.includes("انتظار")) return "WAITING_PARTS";
  return null;
}

function workTypeOf(v: unknown): WorkType {
  const s = str(v);
  if (s === "REPAIR" || s.includes("طارئ")) return "REPAIR";
  return "MAINTENANCE";
}

interface PartsCell {
  name: string;
  code: string | null;
  qty: number | null;
  notes: string | null;
}

function parsePartsCell(v: unknown): PartsCell[] {
  const s = str(v);
  if (!s) return [];
  const out: PartsCell[] = [];
  for (const chunk of s.split(/;|;;/)) {
    const t = chunk.trim();
    if (!t) continue;
    const m = t.match(/^(.*?)(?:\s*[x×*]\s*([\d.]+))?$/i);
    if (!m) continue;
    const name = m[1].trim();
    if (!name) continue;
    out.push({ name, code: null, qty: m[2] ? Number(m[2]) : null, notes: null });
  }
  return out;
}

function partsToCell(parts: { name: string; qty: number | null }[]): string {
  return parts.map((p) => (p.qty != null ? `${p.name}×${p.qty}` : p.name)).join("; ");
}

function sheetFromAoa(aoa: unknown[][]): XLSX.WorkBook {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = (aoa[0] ?? []).map(() => ({ wch: 18 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  return wb;
}

type SheetData = { name: string; rows: unknown[][] };

function sheetsFromBuffer(buffer: Buffer): SheetData[] {
  const head = buffer.subarray(0, 4);
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const isOle = head[0] === 0xd0 && head[1] === 0xcf;
  const isBiff = head[0] === 0x09 && head[1] === 0x00;
  const looksBinary = isZip || isOle || isBiff;

  if (!looksBinary) {
    // CSV: نحاول UTF-8 (مع/بدون BOM) وبعدها Windows-1256 لملفات Excel العربي القديمة
    const utf8 = new TextDecoder("utf-8").decode(buffer).replace(/^﻿/, "");
    let text = utf8;
    if (utf8.includes("�")) {
      text = new TextDecoder("windows-1256").decode(buffer).replace(/^﻿/, "");
    }
    const wb = XLSX.read(text, { type: "string", raw: false });
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) fail("الملف لا يحتوي على بيانات", 400);
    return [{ name: wb.SheetNames[0] || "CSV", rows: XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" }) as unknown[][] }];
  }

  const wb = XLSX.read(buffer, { type: "buffer" });
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    return { name, rows: ws ? (XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" }) as unknown[][]) : [] };
  }).filter((s) => s.rows.length > 0);
}

function sheetSignature(rows: unknown[][]) {
  const hIdx = findHeaderRow(rows);
  const cells = new Set<string>();
  if (hIdx !== -1) {
    // الرؤوس ممكن تكون موزعة على صفوف حول صف الرأس الرئيسي (فوق أو تحت)
    for (const row of [rows[hIdx - 2], rows[hIdx - 1], rows[hIdx], rows[hIdx + 1]]) {
      if (!row) continue;
      for (const c of row) {
        const n = norm(c);
        if (n) cells.add(n);
      }
    }
  }
  const has = (sub: string) => [...cells].some((c) => c.includes(sub));
  return {
    hIdx,
    hasDate: cells.has("التاريخ") || cells.has("تاريخ"),
    hasPart: has("صنف"),
    hasWO: has("امر الشغل") || has("نوع الصيانه") || has("الورشه"),
  };
}

function sheetMatches(entity: Entity, rows: unknown[][]): boolean {
  const s = sheetSignature(rows);
  if (s.hIdx === -1) return false;
  if (entity === "dailylogs") return s.hasDate && !s.hasPart;
  // فورم «work» فيه نوع أمر الشغل والورشة لكنه طلب واحد مش جدول — لازم معاه
  // عمود «التاريخ» فعليًا عشان يعتبر سجل أوامر شغل.
  if (entity === "maintenance") return s.hasPart || (s.hasDate && s.hasWO);
  return false;
}

function pickSheet(entity: Entity, sheets: SheetData[], sheetName?: string): SheetData {
  if (sheets.length === 0) fail("الملف لا يحتوي على بيانات", 400);
  if (sheetName) {
    const s = sheets.find((x) => x.name === sheetName);
    if (!s) fail(`الشيت «${sheetName}» غير موجود — الملف فيه: ${sheets.map((x) => x.name).join("، ")}`, 400);
    return s;
  }
  const matched = sheets.find((s) => sheetMatches(entity, s.rows));
  if (matched) return matched;
  return sheets[0];
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
  warnings: string[];
}

function findHeaderRow(rows: unknown[][]): number {
  return rows.findIndex((row) =>
    row.some((c) => {
      const n = norm(c);
      return n === "كود المعده" || n === "الكود" || n === "رقم امر الشغل";
    })
  );
}

function locateLayout(rows: unknown[][], entity: Entity) {
  const hIdx = findHeaderRow(rows);
  if (hIdx === -1) {
    fail(
      "لم يتم العثور على رأس الأعمدة — الملف لازم يحتوي عمود «كود المعدة» أو «الكود» في أول الصفوف",
      400
    );
  }
  let headers = rows[hIdx];
  let dataStart = hIdx + 1;
  // شيت اليومي: الرأس ممكن يكون ممتد على صفوف حول صف الرأس الرئيسي.
  // - الصف اللي تحت (نهاري/ليلي/عدد/النوع أو المشروع/القطاع في الملفات القديمة)
  // - وصفوف فوقه (المشروع:/التاريخ/القطاع في الملفات الجديدة)
  // الأولوية للصف الأقرب للبيانات، والأعمدة الفارغة في كل الصفوف تسيب فاضية.
  if (
    entity === "dailylogs" &&
    !headers.some((c) => norm(c) === "التاريخ" || norm(c) === "تاريخ")
  ) {
    const width = Math.max(
      headers.length,
      ...(hIdx + 1 < rows.length ? [rows[hIdx + 1].length] : []),
      ...(hIdx - 1 >= 0 ? [rows[hIdx - 1].length] : []),
      ...(hIdx - 2 >= 0 ? [rows[hIdx - 2].length] : [])
    );
    headers = Array.from({ length: width }, (_, i) => {
      if (str(headers[i])) return headers[i];
      for (const j of [hIdx + 1, hIdx - 1, hIdx - 2]) {
        const v = rows[j]?.[i];
        if (v !== undefined && str(v)) return v;
      }
      return "";
    });
    dataStart = hIdx + 2;
  }
  return { headers, col: makeColFinder(headers), dataStart, hIdx };
}

/**
 * Find an existing project by its normalized Arabic name, or create it.
 * Normalization prevents "ساوثميد" / "ساوث ميد " from creating duplicates.
 * A per-process cache keeps repeated 300-row imports from re-querying.
 */
const projectNameCache = new Map<string, number>();
async function ensureProjectByName(name: string): Promise<number> {
  const clean = name.trim();
  const key = norm(clean);
  if (!key) throw Object.assign(new Error("اسم المشروع مطلوب"), { status: 400 });

  const cached = projectNameCache.get(key);
  if (cached) return cached;

  const looseKey = key.replace(/\s+/g, "");
  const projects = await prisma.project.findMany({ select: { id: true, name: true } });
  const hit = projects.find(
    (p) => norm(p.name) === key || norm(p.name).replace(/\s+/g, "") === looseKey
  );
  const id = hit ? hit.id : (await prisma.project.create({ data: { name: clean } })).id;
  projectNameCache.set(key, id);
  return id;
}

async function ensureSector(projectId: number, name: string): Promise<number> {
  // القطاع التشغيلي بيتعمل/بيتعاد استخدامه مع ربط ProjectSector إجباري — نفس قاعدة M:N
  return ensureSectorLink(projectId, name);
}

async function resolveEquipmentBatch(
  codes: string[],
  cache: Map<string, number>,
  names?: Map<string, string>,
  serials?: Map<string, number>
) {
    const serialMaxInt32 = 2147483647; // حد INT4 في PostgreSQL
    const safeSerial = (serial: number | null | undefined): number | null =>
      serial == null || serial > serialMaxInt32 || serial < -serialMaxInt32
        ? null
        : serial;
    const missing = [...new Set(codes.filter((c) => c && !cache.has(c)))];
  if (missing.length === 0) return;
  const found = await prisma.equipment.findMany({
    where: { code: { in: missing } },
    select: { id: true, code: true, serialNumber: true },
  });
  for (const f of found) {
    cache.set(f.code, f.id);
    // استيراد الرقم التسلسلي من شيت day للمعدات اللي ملهاش رقم —
    // ومش بنغيّر رقم موجود (التسجيل هو مصدر الترقيم التلقائي).
    const serial = safeSerial(serials?.get(f.code));
    if (f.serialNumber == null && serial != null) {
      try {
        await prisma.equipment.update({ where: { id: f.id }, data: { serialNumber: serial } });
      } catch (err) {
        // تعارض الفريد (projectId, serialNumber) — نسيب الرقم فاضي بدل ما نكسر الاستيراد
        if ((err as { code?: string })?.code !== "P2002") throw err;
      }
    }
  }
  for (const code of missing) {
    if (cache.has(code)) continue;
    // New equipment: keep the code as the key, use the serial number as the
    // display name when the sheet provided one.
    const name = names?.get(code)?.trim() || code;
    const serial = serials?.get(code);
    try {
      const eq = await prisma.equipment.create({
        data: { code, name, ...(serial != null ? { serialNumber: serial } : {}) },
      });
      cache.set(code, eq.id);
    } catch (err) {
      if ((err as { code?: string })?.code !== "P2002") throw err;
      // تعارض رقم تسلسلي داخل نفس المشروع — أنشئ المعدة بدون رقم
      const eq = await prisma.equipment.create({ data: { code, name } });
      cache.set(code, eq.id);
    }
  }
}

/**
 * Best-effort serial-number column when the header is a bare "م".
 * A real row-number column stays small (1..N); asset serials are large.
 */
function guessSerialColumn(
  headers: unknown[],
  rows: unknown[][],
  dataStart: number,
  exclude: number | null
): number | null {
  const candidates = headers
    .map((h, i) => ({ i, n: norm(h) }))
    .filter(({ i, n }) => i !== exclude && (n === "م" || n === "م." || n === "مسلسل"))
    .map(({ i }) => i);
  for (const i of candidates) {
    let hits = 0;
    for (let r = dataStart; r < rows.length && hits < 3; r++) {
      const v = Number(rows[r]?.[i]);
      if (Number.isFinite(v) && v >= 100000) hits++;
    }
    if (hits >= 2) return i;
  }
  return null;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function dayKey(date: Date, equipmentId: number) {
  return `${date.toISOString().slice(0, 10)}|${equipmentId}`;
}

export async function exportEntity(entity: Entity): Promise<{ buffer: Buffer; filename: string }> {
  let aoa: unknown[][] = [];
  const today = fmtDate(new Date());

  if (entity === "projects") {
    aoa = [["الكود", "الاسم", "الوصف", "عدد المعدات"]];
    const projects = await prisma.project.findMany({
      include: { _count: { select: { equipment: true } } },
      orderBy: { id: "asc" },
    });
    for (const p of projects) aoa.push([p.code ?? "", p.name, p.description ?? "", p._count.equipment]);
  } else if (entity === "equipments") {
    aoa = [["الكود", "الاسم", "المشروع", "القطاع", "تاريخ الإضافة"]];
    const eqs = await prisma.equipment.findMany({
      include: { project: true, sector: true },
      orderBy: { id: "asc" },
    });
    for (const e of eqs) {
      aoa.push([e.code, e.name, e.project?.name ?? "", e.sector?.name ?? "", fmtDate(e.createdAt)]);
    }
  } else if (entity === "dailylogs") {
    aoa = [
      [
        "التاريخ",
        "كود المعدة",
        "العداد النهاية",
        "ساعات التشغيل",
        "الديزل",
        "نوع الإنتاجية",
        "عدد الإنتاجية",
        "الحالة",
        "ملاحظة الحالة",
        "ملاحظات",
      ],
    ];
    const logs = await prisma.dailyLog.findMany({
      include: { equipment: { include: { project: true } } },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    for (const l of logs) {
      aoa.push([
        fmtDate(l.date),
        l.equipment.code,
        l.endMeter ?? "",
        l.operatingHours ?? "",
        l.diesel ?? "",
        l.productivityType ?? "",
        l.productivityCount ?? "",
        l.condition ? CONDITION_AR[l.condition] : "",
        l.conditionNote ?? "",
        l.notes ?? "",
      ]);
    }
  } else if (entity === "maintenance") {
    aoa = [
      [
        "رقم أمر الشغل",
        "التاريخ",
        "تاريخ الانتهاء",
        "كود المعدة",
        "نوع الأمر",
        "نوع الصيانة",
        "الورشة",
        "العداد",
        "كم العداد",
        "الحالة",
        "نوع العمل",
        "وصف العطل",
        "الإجراء",
        "ملاحظات",
        "الأصناف",
      ],
    ];
    const orders = await prisma.maintenance.findMany({
      include: {
        equipment: true,
        workParts: { orderBy: { id: "asc" } },
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    for (const o of orders) {
      aoa.push([
        o.workOrderNo ?? "",
        fmtDate(o.date),
        o.endDate ? fmtDate(o.endDate) : "",
        o.equipment.code,
        o.orderType ?? "",
        o.maintenanceType ?? "",
        o.workshop ?? "",
        o.meterReading ?? "",
        o.kmMeter ?? "",
        STATUS_AR[o.status] ?? o.status,
        WORKTYPE_AR[o.workType] ?? o.workType,
        o.description ?? "",
        o.action ?? "",
        o.notes ?? "",
        partsToCell(o.workParts),
      ]);
    }
  } else if (entity === "partschedules") {
    aoa = [["كود المعدة", "الصنف", "الفترة", "الوحدة", "ملاحظات"]];
    const rows = await prisma.partSchedule.findMany({
      include: { equipment: true },
      orderBy: [{ equipmentId: "asc" }, { id: "asc" }],
    });
    for (const s of rows) aoa.push([s.equipment.code, s.partName, s.interval, s.unit, s.notes ?? ""]);
  } else if (entity === "users") {
    aoa = [["الاسم", "البريد", "الدور", "مفعل", "تاريخ الإضافة"]];
    const users = await prisma.user.findMany({ orderBy: { id: "asc" } });
    for (const u of users) {
      aoa.push([u.name, u.email, u.role, u.active ? "نعم" : "لا", fmtDate(u.createdAt)]);
    }
  }

  const wb = sheetFromAoa(aoa);
  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return { buffer, filename: `${entity}-${today}.xlsx` };
}

/**
 * تصدير كل جداول التطبيق إلى ملف SQLite واحد مع كشف الأخطاء لكل صف.
 * يعيد { buffer, filename, errors } حيث errors تحتوي على صفوف تعذر تصديرها مع سبب الفشل.
 */
export interface SqliteExportRowError {
  table: string;
  row: number;
  primaryKey?: string;
  error: string;
}

export interface SqliteExportResult {
  buffer: Buffer;
  filename: string;
  errors: SqliteExportRowError[];
}

export async function exportSqlite(): Promise<SqliteExportResult> {
  const initSqlJs = await import("sql.js");
  const { default: initDb } = initSqlJs;

  const DB = await initDb();
  const errors: SqliteExportRowError[] = [];

  // إنشاء الجداول بنفس أسماء الأعمدة المستخدمة في التصدير إلى Excel
  DB.run(`
    CREATE TABLE IF NOT EXISTS المشاريع (
      الكود TEXT,
      الاسم TEXT,
      الوصف TEXT,
      "عدد المعدات" INTEGER
    );
    CREATE TABLE IF NOT EXISTS المعدات (
      الكود TEXT,
      الاسم TEXT,
      المشروع TEXT,
      القطاع TEXT,
      "تاريخ الإضافة" TEXT
    );
    CREATE TABLE IF NOT EXISTS "السجل اليومي" (
      التاريخ TEXT,
      "كود المعدة" TEXT,
      "العداد النهاية" TEXT,
      "ساعات التشغيل" TEXT,
      الديزل TEXT,
      "نوع الإنتاجية" TEXT,
      "عدد الإنتاجية" TEXT,
      الحالة TEXT,
      "ملاحظة الحالة" TEXT,
      ملاحظات TEXT
    );
    CREATE TABLE IF NOT EXISTS "أوامر الشغل" (
      "رقم أمر الشغل" TEXT,
      التاريخ TEXT,
      "تاريخ الانتهاء" TEXT,
      "كود المعدة" TEXT,
      "نوع الأمر" TEXT,
      "نوع الصيانة" TEXT,
      الورشة TEXT,
      العداد TEXT,
      "كم العداد" TEXT,
      الحالة TEXT,
      "نوع العمل" TEXT,
      "وصف العطل" TEXT,
      الإجراء TEXT,
      ملاحظات TEXT,
      الأصناف TEXT
    );
    CREATE TABLE IF NOT EXISTS "مواعيد الأصناف" (
      "كود المعدة" TEXT,
      الصنف TEXT,
      الفترة TEXT,
      الوحدة TEXT,
      ملاحظات TEXT
    );
    CREATE TABLE IF NOT EXISTS المستخدمون (
      الاسم TEXT,
      البريد TEXT,
      الدور TEXT,
      مفعل TEXT,
      "تاريخ الإضافة" TEXT
    );
  `);

  const stmt = (table: string, cols: string[]) => {
    const placeholders = cols.map(() => "?").join(", ");
    const colList = cols.map((c) => `"${c}"`).join(", ");
    return DB.prepare(`INSERT INTO "${table}" (${colList}) VALUES (${placeholders})`);
  };

  const insertRows = async (
    table: string,
    cols: string[],
    rows: unknown[][],
    getPk?: (r: unknown[]) => string | undefined
  ) => {
    const s = stmt(table, cols);
    for (let i = 0; i < rows.length; i++) {
      try {
        s.run(rows[i]);
        s.finalize?.(); // तैयार للصف التالي — sql.js يسمح بإعادة تشغيل نفس البيان
      } catch (err: any) {
        errors.push({
          table,
          row: i + 2, // صف البيانات يبدأ من الصف 2 (الصف 1 هو الرؤوس)
          primaryKey: getPk?.(rows[i]),
          error: err?.message ?? String(err),
        });
      } finally {
        // لا ننهي البيان هنا لأننا نعيد استخدامه — لكن sql.js يدعم إعادة التشغيل
      }
    }
    s.finalize();
  };

  // المشاريع
  const projects = await prisma.project.findMany({
    include: { _count: { select: { equipment: true } } },
    orderBy: { id: "asc" },
  });
  const projectRows = projects.map((p) => [p.code ?? "", p.name, p.description ?? "", p._count.equipment]);
  await insertRows("المشاريع", ["الكود", "الاسم", "الوصف", "عدد المعدات"], projectRows, (r) => String(r[0] || r[1]));

  // المعدات
  const eqs = await prisma.equipment.findMany({
    include: { project: true, sector: true },
    orderBy: { id: "asc" },
  });
  const equipmentRows = eqs.map((e) => [e.code, e.name, e.project?.name ?? "", e.sector?.name ?? "", fmtDate(e.createdAt)]);
  await insertRows("المعدات", ["الكود", "الاسم", "المشروع", "القطاع", "تاريخ الإضافة"], equipmentRows, (r) => String(r[0] || r[1]));

  // السجل اليومي
  const logs = await prisma.dailyLog.findMany({
    include: { equipment: { include: { project: true } } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const dailyLogRows = logs.map((l) => [
    fmtDate(l.date),
    l.equipment.code,
    l.endMeter ?? "",
    l.operatingHours ?? "",
    l.diesel ?? "",
    l.productivityType ?? "",
    l.productivityCount ?? "",
    l.condition ? CONDITION_AR[l.condition] : "",
    l.conditionNote ?? "",
    l.notes ?? "",
  ]);
  await insertRows("السجل اليومي", ["التاريخ", "كود المعدة", "العداد النهاية", "ساعات التشغيل", "الديزل", "نوع الإنتاجية", "عدد الإنتاجية", "الحالة", "ملاحظة الحالة", "ملاحظات"], dailyLogRows);

  // أوامر الشغل
  const orders = await prisma.maintenance.findMany({
    include: { equipment: true, workParts: { orderBy: { id: "asc" } } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const maintenanceRows = orders.map((o) => [
    o.workOrderNo ?? "",
    fmtDate(o.date),
    o.endDate ? fmtDate(o.endDate) : "",
    o.equipment.code,
    o.orderType ?? "",
    o.maintenanceType ?? "",
    o.workshop ?? "",
    o.meterReading ?? "",
    o.kmMeter ?? "",
    STATUS_AR[o.status] ?? o.status,
    WORKTYPE_AR[o.workType] ?? o.workType,
    o.description ?? "",
    o.action ?? "",
    o.notes ?? "",
    partsToCell(o.workParts),
  ]);
  await insertRows("أوامر الشغل", ["رقم أمر الشغل", "التاريخ", "تاريخ الانتهاء", "كود المعدة", "نوع الأمر", "نوع الصيانة", "الورشة", "العداد", "كم العداد", "الحالة", "نوع العمل", "وصف العطل", "الإجراء", "ملاحظات", "الأصناف"], maintenanceRows, (r) => String(r[0] || r[3]));

  // مواعيد الأصناف
  const schedules = await prisma.partSchedule.findMany({
    include: { equipment: true },
    orderBy: [{ equipmentId: "asc" }, { id: "asc" }],
  });
  const partScheduleRows = schedules.map((s) => [s.equipment.code, s.partName, s.interval, s.unit, s.notes ?? ""]);
  await insertRows("مواعيد الأصناف", ["كود المعدة", "الصنف", "الفترة", "الوحدة", "ملاحظات"], partScheduleRows);

  // المستخدمون
  const users = await prisma.user.findMany({ orderBy: { id: "asc" } });
  const userRows = users.map((u) => [u.name, u.email, u.role, u.active ? "نعم" : "لا", fmtDate(u.createdAt)]);
  await insertRows("المستخدمون", ["الاسم", "البريد", "الدور", "مفعل", "تاريخ الإضافة"], userRows);

  // تصدير قاعدة البيانات في الذاكرة إلى Buffer
  const today = fmtDate(new Date());
  const data = DB.export();
  const buffer = Buffer.from(data);
  const filename = `sarf-export-${today}.sqlite`;

  return { buffer, filename, errors };
}

export async function importEntity(
  entity: Entity,
  buffer: Buffer,
  sheetName?: string,
  fileName?: string,
  userId?: number
): Promise<ImportResult> {
  // Fresh master lookups for every import (projects may have been deleted since).
  projectNameCache.clear();
  const sheets = sheetsFromBuffer(buffer);
  let chosen = pickSheet(entity, sheets, sheetName);
  // فورم «work» في ملفات الـ day الجديدة طلب صيانة واحد مش جدول — لو اتبعت
  // (اختيار يدوي أو تلقائي) بنجرب شيت الصيانة الحقيقي في نفس الملف بدل الفشل.
  let sheetNote: string | null = null;
  if (entity === "maintenance" && !sheetMatches(entity, chosen.rows)) {
    const alt = sheets.find((s) => s !== chosen && sheetMatches(entity, s.rows));
    if (alt) {
      sheetNote = `الشيت «${chosen.name}» فورم طلب صيانة واحد مش جدول أوامر شغل — تم استيراد «${alt.name}» (سجل الصيانة) بدلًا منه.`;
      chosen = alt;
    }
  }
  const allRows = chosen.rows;
  const { headers, col, dataStart, hIdx } = locateLayout(allRows, entity);
  const result: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [], warnings: [] };
  if (sheetNote) result.warnings.push(sheetNote);
  const eqCache = new Map<string, number>();
  // معرّفات السجلات اللي الاستيراد ده أنشأها — تُحفظ في سجل الاستيراد لحذفها لاحقًا
  const createdIds: number[] = [];
  const MAX_ERRORS = 50;

  console.log(
    `[import:${entity}] sheet="${chosen.name}" sheets=[${sheets
      .map((s) => s.name + (s === chosen ? "*" : ""))
      .join(", ")}] rows=${allRows.length} dataStart=${dataStart + 1} headers=[${headers
      .map((h) => str(h))
      .filter(Boolean)
      .join(" | ")}]`
  );

  const pushErr = (rowNo: number, message: string) => {
    result.skipped++;
    if (result.errors.length < MAX_ERRORS) result.errors.push({ row: rowNo, message });
    if (result.errors.length <= 8) console.warn(`[import:${entity}] row ${rowNo}: ${message}`);
  };

  const g = (r: unknown[], i: number | null): string => (i == null ? "" : str(r[i]));
  const gn = (r: unknown[], i: number | null): number | null => (i == null ? null : numOrNull(r[i]));

  // ربط المعدة بمشروع/قطاع من ملفات اليومي القديمة (لو المعدة بدون مشروع)
  const eqMeta = new Map<string, { projName: string | null; secName: string | null }>();
  const rememberMeta = (code: string, projName: string | null, secName: string | null) => {
    if (!code || !projName) return;
    const cur = eqMeta.get(code);
    if (cur) {
      if (!cur.projName) eqMeta.set(code, { projName, secName: secName || cur.secName });
    } else {
      eqMeta.set(code, { projName, secName });
    }
  };
  const applyEqMeta = async () => {
    /** معدات مربوطة بمشروع مختلف عن الشيت — لا نغيّرها تلقائيًا لكن ننبّه. */
    const differentProject: string[] = [];
    const failed: string[] = [];
    for (const [code, meta] of eqMeta) {
      if (!meta.projName) continue;
      try {
        const eq = await prisma.equipment.findUnique({ where: { code } });
        if (!eq) continue;
        const projectId = await ensureProjectByName(meta.projName);
        const sectorId = meta.secName ? await ensureSector(projectId, meta.secName) : null;
        if (eq.projectId && eq.projectId !== projectId) differentProject.push(code);
        const needs =
          (!eq.projectId && projectId) ||
          (!eq.sectorId && sectorId);
        if (!needs) continue;
        const patch = {
          ...(!eq.projectId ? { projectId } : {}),
          ...(!eq.sectorId && sectorId ? { sectorId } : {}),
        };
        try {
          await prisma.equipment.update({ where: { id: eq.id }, data: patch });
        } catch (err) {
          // تعارض فريد (غالبًا رقم تسلسلي مكرر داخل نفس المشروع): الأسوأ إن المعدة
          // تفضل بلا مشروع وتختفي من كل الفلاتر — فنربط المشروع/القطاع ونسيب الرقم.
          if ((err as { code?: string })?.code !== "P2002") throw err;
          await prisma.equipment.update({
            where: { id: eq.id },
            data: { ...patch, serialNumber: null },
          });
        }
      } catch {
        failed.push(code);
      }
    }
    if (differentProject.length > 0) {
      result.warnings.push(
        `معدات مسجلة بمشروع مختلف عن الشيت (لم تُنقل تلقائيًا): ${differentProject
          .slice(0, 10)
          .join("، ")}${differentProject.length > 10 ? "…" : ""} — لن تظهر عند فلترة التنبيهات بمشروع الشيت.`
      );
    }
    if (failed.length > 0) {
      result.warnings.push(
        `تعذّر ربط مشروع/قطاع لبعض المعدات: ${failed.slice(0, 10).join("، ")}${failed.length > 10 ? "…" : ""}`
      );
    }
  };

  if (entity === "projects") {
    const cCode = col(["الكود", "كود المشروع"]);
    const cName = col(["الاسم", "اسم المشروع"]);
    const cDesc = col(["الوصف"]);
    for (let i = dataStart; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.every((c) => str(c) === "")) continue;
      const code = g(r, cCode) || null;
      const name = g(r, cName);
      if (!name) {
        pushErr(i + 1, "الاسم مطلوب");
        continue;
      }
      try {
        const existing = await prisma.project.findFirst({
          where: code ? { code } : { name, code: null },
        });
        if (existing) {
          await prisma.project.update({
            where: { id: existing.id },
            data: { name, description: g(r, cDesc) || null, ...(code ? { code } : {}) },
          });
          result.updated++;
        } else {
          const made = await prisma.project.create({ data: { code, name, description: g(r, cDesc) || null } });
          createdIds.push(made.id);
          result.created++;
        }
      } catch {
        pushErr(i + 1, "تعذّر الحفظ");
      }
    }
  } else if (entity === "equipments") {
    const cCode = col(["الكود", "كود المعدة"]);
    const cName = col(["الاسم", "اسم المعدة"]);
    const cProj = col(["المشروع", "المشروع:"]);
    const cSec = col(["القطاع"]);

    interface EqRow {
      rowNo: number;
      code: string;
      name: string;
      projName: string;
      secName: string;
    }
    const byCode = new Map<string, EqRow>();
    for (let i = dataStart; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.every((c) => str(c) === "")) continue;
      const code = g(r, cCode);
      if (!code) {
        pushErr(i + 1, "الكود مطلوب");
        continue;
      }
      byCode.set(code, {
        rowNo: i + 1,
        code,
        name: g(r, cName),
        projName: g(r, cProj),
        secName: g(r, cSec),
      });
    }

    const codes = [...byCode.keys()];
    const existed = new Set(
      (await prisma.equipment.findMany({ where: { code: { in: codes } }, select: { code: true } })).map(
        (x) => x.code
      )
    );

    const projCache = new Map<string, number>();
    const secCache = new Map<string, number>();
    const resolveMeta = async (projName: string, secName: string) => {
      if (!projName) return { projectId: null as number | null, sectorId: null as number | null };
      let projectId = projCache.get(projName);
      if (!projectId) {
        projectId = await ensureProjectByName(projName);
        projCache.set(projName, projectId);
      }
      let sectorId: number | null = null;
      if (secName) {
        const k = `${projName}|${secName}`;
        sectorId = secCache.get(k) ?? null;
        if (!sectorId) {
          sectorId = await ensureSector(projectId, secName);
          secCache.set(k, sectorId);
        }
      }
      return { projectId, sectorId };
    };

    const toCreate: (EqRow & { projectId: number | null; sectorId: number | null })[] = [];
    for (const p of byCode.values()) {
      if (existed.has(p.code)) continue;
      const meta = await resolveMeta(p.projName, p.secName);
      toCreate.push({ ...p, ...meta });
    }
    for (const c of chunk(toCreate, 300)) {
      await prisma.equipment.createMany({
        data: c.map((p) => ({
          code: p.code,
          name: p.name || p.code,
          projectId: p.projectId,
          sectorId: p.sectorId,
        })),
        skipDuplicates: true,
      });
      result.created += c.length;
    }
    if (toCreate.length > 0) {
      // createMany لا يُرجع المعرّفات — نجلبها بعد الإنشاء لتتبّع سجل الاستيراد
      const made = await prisma.equipment.findMany({
        where: { code: { in: toCreate.map((p) => p.code) } },
        select: { id: true },
      });
      createdIds.push(...made.map((m) => m.id));
    }

    const toUpdate = [...byCode.values()].filter((p) => existed.has(p.code));
    for (const c of chunk(toUpdate, 20)) {
      await Promise.all(
        c.map(async (p) => {
          try {
            const { projectId, sectorId } = await resolveMeta(p.projName, p.secName);
            const data = {
              ...(p.name ? { name: p.name } : {}),
              ...(projectId ? { projectId } : {}),
              ...(sectorId ? { sectorId } : {}),
            };
            if (Object.keys(data).length > 0) {
              await prisma.equipment.update({ where: { code: p.code }, data });
            }
            result.updated++;
          } catch {
            pushErr(p.rowNo, "تعذّر حفظ المعدة");
          }
        })
      );
    }

    const all = await prisma.equipment.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
    for (const e of all) eqCache.set(e.code, e.id);
  } else if (entity === "dailylogs") {
    // Equipment key: "كود المعدة" first, then the serial number as fallback.
    const eqCols = detectDailyLogEquipmentColumns(headers);
    const cCode = eqCols.keyIndex;
    if (cCode == null) {
      result.warnings.push(
        "لم يتم العثور على عمود «كود المعدة» ولا «الرقم التسلسلي» — لن يمكن ربط السجلات بالمعدات."
      );
    }
    const cDate = col(["التاريخ", "تاريخ"]);
    const cEnd = col(["العداد النهاية", "عداد الساعات", "عداد ساعات", "الساعة"]);
    const cHours = col(["ساعات التشغيل", "الساعات"]);
    const cDiesel = col(["السولار", "الديزل"]);
    const cProdType = col(["نوع الانتاجية", "نوع الإنتاجية", "الانتاجية", "الإنتاجية"]);
    const cProdCount = col(["عدد الانتاجية", "عدد الإنتاجية", "كم الانتاجية"]);
    const cCond = col(["الصلاحية", "الحالة"]);
    const cCondNote = col(["ملاحظة الحالة"]);
    const cNotes = col(["ملاحظات"]);
    // عمود «الساعة» (أو «معدل تغيير الزيت\الساعة») في شيت اليومية — احتياطي لو
    // الشيت المستورد مفيهوش إعدادساعات من SHEET2.
    const cOilIntervalHours = detectOilHoursIntervalColumn(headers);
    // عمود «الكيلو» (أو «معدل تغيير زيت \كيلو متر») — فترة تغيير الزيت بالكيلومترات.
    const cOilIntervalKm = detectOilKmIntervalColumn(headers);
    // المصدر الأساسي لفترات تغيير الزيت هو عمودا «الساعة» و«الكيلو» في شيت SHEET2.
    // SHEET2 فيه صف لكل معدة لكل يوم، فآخر قيمة للمعدة هي الإعداد الحالي.
    const sheet2OilHours = (() => {
      const named = sheets.find((s) => s.name.trim().toLowerCase() === "sheet2");
      if (named) return extractSheet2OilHours(named.rows);
      for (const s of sheets) {
        if (s === chosen) continue;
        const cfg = extractSheet2OilHours(s.rows);
        if (cfg) return cfg;
      }
      return null;
    })();
    if (sheet2OilHours) {
      console.log(
        `[import:dailylogs] oil intervals from SHEET2: codes=${sheet2OilHours.byCode.size} single=${
          sheet2OilHours.singleValue ?? "-"
        } hourCol=${sheet2OilHours.hourColumnIndex} kmCodes=${sheet2OilHours.kmByCode.size} kmSingle=${
          sheet2OilHours.singleKmValue ?? "-"
        } kmCol=${sheet2OilHours.kmColumnIndex ?? "-"} codeCol=${sheet2OilHours.codeColumnIndex ?? "-"}`
      );
    }
    // «اَخر عداد تغيير زيت» (ساعات) و«عداد كيلومتر» (كم) — أساس حساب التنبيه حتى
    // لو مفيش أوامر صيانة مستوردة. شيت RAS EL TEEN ليس فيه رؤوس لهذين العمودين
    // (أعمدة 19/20)، فيتم التعرف عليهما من الشكل المعروف بدل تجاهلهما.
    const oilLastChangeCols = detectOilLastChangeColumns(headers);
    const cOilLastChange = oilLastChangeCols.hoursIndex;
    const cOilLastChangeKm = oilLastChangeCols.kmIndex;
    // Project/sector come ONLY from the Excel row. Detection is explicit so a
    // missing column produces a warning instead of mapping an unrelated column.
    const layout = detectDailyLogColumns(headers);
    result.warnings.push(...layout.warnings);
    const titleVals = extractTitleProjectSector(allRows, hIdx);
    // تاريخ الشيت (خلية «التاريخ:» فوق الجدول) — احتياطي للصفوف اللي خلية تاريخها فاضية
    const titleDate = parseDate(extractTitleDate(allRows, hIdx));
    const cProj = layout.projectNameIndex;
    const cProjCode = layout.projectCodeIndex;
    const cSec = layout.sectorIndex;
    const serialIndex =
      eqCols.serialIndex ?? guessSerialColumn(headers, allRows, dataStart, cCode);
    const effectiveLayout = {
      hasProject: layout.hasProject || !!titleVals.projectName,
      hasSector: layout.hasSector || !!titleVals.sectorName,
    };
    console.log(
      `[import:dailylogs] project="${layout.projectNameHeader ?? titleVals.projectName ?? "-"}" projectCode="${
        layout.projectCodeHeader ?? "-"
      }" sector="${layout.sectorHeader ?? titleVals.sectorName ?? "-"}" warnings=${layout.warnings.length}`
    );
    if (cDate == null) {
      fail("الملف مفيهوش عمود «التاريخ» — ده ملف يومية أصلًا؟", 400);
    }

    // Read the project/sector text for a row. The row wins; the sheet title is
    // only a fallback (and for `day` sheets the title is often the only source).
    const rowProjectName = (r: unknown[]) =>
      cProj != null ? g(r, cProj) || titleVals.projectName || "" : titleVals.projectName || "";
    const rowProjectCode = (r: unknown[]) => (cProjCode != null ? g(r, cProjCode) : "");
    const rowSectorName = (r: unknown[]) =>
      cSec != null ? g(r, cSec) || titleVals.sectorName || "" : titleVals.sectorName || "";

    // Master data is used for IDs only. It can never supply or replace the
    // Excel project/sector text.
    const loadMaster = async () => {
      const [projects, links] = await Promise.all([
        prisma.project.findMany({ select: { id: true, code: true, name: true } }),
        prisma.projectSector.findMany({
          where: { active: true },
          select: { projectId: true, sectorId: true, sector: { select: { name: true } } },
        }),
      ]);
      return createMasterIndex(
        projects,
        links.map((l) => ({ projectId: l.projectId, sectorId: l.sectorId, sectorName: l.sector.name }))
      );
    };
    let master = await loadMaster();

    // ------------------------------------------------------------------
    // Auto-provision master data from the uploaded day sheet:
    //   - missing project names are created
    //   - missing sectors are created and linked to their project
    // This runs BEFORE snapshots are built so the imported logs get the
    // resolved projectId/sectorId on the very first import.
    // ------------------------------------------------------------------
    const distinctProjects = new Map<string, { name: string; code: string }>();
    const distinctSectors = new Map<string, { projectKey: string; name: string }>();
    // Don't create junk master rows from placeholder text.
    const PLACEHOLDER_NAMES = new Set(
      ["غير محدد", "بدون", "بدون مشروع", "بدون قطاع", "غير معروف", "-"].map((v) => norm(v))
    );
    for (let i = dataStart; i < allRows.length; i++) {
      const r = allRows[i];
      if (!r || r.every((c) => str(c) === "")) continue;
      const projName = rowProjectName(r);
      const projectKey = norm(projName);
      if (!projName || PLACEHOLDER_NAMES.has(projectKey)) continue;
      if (!distinctProjects.has(projectKey)) {
        distinctProjects.set(projectKey, { name: projName, code: rowProjectCode(r) });
      }
      const secName = rowSectorName(r);
      const sectorKey = norm(secName);
      if (secName && !PLACEHOLDER_NAMES.has(sectorKey)) {
        distinctSectors.set(`${projectKey}|${sectorKey}`, { projectKey, name: secName });
      }
    }

    const projectIdByKey = new Map<string, number>();
    let createdProjects = 0;
    for (const [key, info] of distinctProjects) {
      const matched = matchProjectId(master, info.name, info.code || null);
      const id = matched ?? (await ensureProjectByName(info.name));
      if (matched == null) createdProjects++;
      projectIdByKey.set(key, id);
    }
    if (createdProjects > 0) master = await loadMaster();

    let createdSectors = 0;
    for (const info of distinctSectors.values()) {
      const projectId = projectIdByKey.get(info.projectKey);
      if (projectId == null) continue;
      if (matchSectorId(master, projectId, info.name) != null) continue;
      await ensureSector(projectId, info.name);
      createdSectors++;
    }
    if (createdSectors > 0) master = await loadMaster();

    if (createdProjects > 0 || createdSectors > 0) {
      result.warnings.push(
        `تم إنشاء ${createdProjects} مشروع و${createdSectors} قطاع تلقائيًا من ملف اليومية.`
      );
    }

    interface DlRow {
      rowNo: number;
      code: string;
      projName: string;
      secName: string;
      data: {
        date: Date;
        endMeter: number | null;
        operatingHours: number | null;
        diesel: number | null;
        productivityType: string | null;
        productivityCount: number | null;
        condition: Condition | null;
        conditionNote: string | null;
        notes: string | null;
      } & Partial<DailyLogSnapshot>;
    }
    const parsed: DlRow[] = [];
    const equipNameByCode = new Map<string, string>();
    const equipSerialByCode = new Map<string, number>();
    /** (مشروع|رقم تسلسلي) → كود المعدة — لمنع تكرار رقم داخل نفس المشروع. */
    const serialOwner = new Map<string, string>();
    /** كود المعدة → فترة تغيير زيت المحرك بالساعات كما هي في الشيت/SHEET2. */
    const oilHoursIntervalByCode = new Map<string, number>();
    /** كود المعدة → فترة تغيير زيت المحرك بالكيلومترات كما هي في الشيت/SHEET2. */
    const oilKmIntervalByCode = new Map<string, number>();
    /** كود المعدة → آخر عداد تغيير زيت كما هو في الشيت. */
    const oilBaselineByCode = new Map<string, number>();
    /** صفوف اتخطّت لعدم وجود تاريخ صالح — تُذكر أسماؤها في نتيجة الاستيراد. */
    const skippedNoDate: string[] = [];
    let titleDateUsed = 0;
    for (let i = dataStart; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.every((c) => str(c) === "")) continue;
      const code = g(r, cCode);
      const dateCell = cDate != null ? r[cDate] : "";
      let date = parseDate(dateCell);
      // خلية التاريخ فاضية (معادلة لسه ماتحسبتش) → نستخدم تاريخ الشيت نفسه
      if (!date && titleDate && str(dateCell) === "") {
        date = titleDate;
        titleDateUsed++;
      }
      if (!date || !code) {
        if (code) skippedNoDate.push(code);
        pushErr(i + 1, !date ? "التاريخ غير صالح" : "كود المعدة مطلوب");
        continue;
      }
      const condCell = g(r, cCond);
      const cond = conditionOf(condCell);
      const condNote = g(r, cCondNote) || (cond == null ? condCell : "");
      const prodCell = g(r, cProdType);
      const prodCountCell = gn(r, cProdCount);
      const prodNumber = prodCell === "" ? null : Number(prodCell);
      // خلية الإنتاجية القديمة: رقم يعني عدد، وغير الرقمي يعني النوع
      const prodIsCount = prodCountCell == null && prodNumber != null && Number.isFinite(prodNumber);

      const projNameText = rowProjectName(r);
      const projCodeText = rowProjectCode(r);
      const secNameText = rowSectorName(r);
      const serialText = serialIndex != null ? g(r, serialIndex) : "";
      if (serialText) equipNameByCode.set(code, serialText);
      // الرقم التسلسلي في الشيت بنفس صيغة الترقيم التلقائي (كود المشروع × مليون + تسلسل)
      const serialNum = Number(serialText);
      if (serialText && Number.isInteger(serialNum) && serialNum >= 100000) {
        const serialKey = `${norm(projNameText)}|${serialNum}`;
        const owner = serialOwner.get(serialKey);
        if (owner == null || owner === code) {
          serialOwner.set(serialKey, code);
          equipSerialByCode.set(code, serialNum);
        }
      }
      const selectedOilHours = cOilIntervalHours != null ? gn(r, cOilIntervalHours) : null;
      // الأولوية لعمود «الساعة» في SHEET2، وبعده عمود الشيت المستورد.
      const sheet2Hours = sheet2OilHours
        ? (sheet2OilHours.byCode.get(oilCodeKey(code)) ?? sheet2OilHours.singleValue)
        : null;
      const oilInterval = deriveOilHoursInterval(sheet2Hours ?? selectedOilHours);
      if (oilInterval != null) {
        oilHoursIntervalByCode.set(code, oilInterval);
      }
      const selectedOilKm = cOilIntervalKm != null ? gn(r, cOilIntervalKm) : null;
      // الأولوية لعمود «الكيلو» في SHEET2، وبعده عمود الشيت المستورد.
      const sheet2Km = sheet2OilHours
        ? (sheet2OilHours.kmByCode.get(oilCodeKey(code)) ?? sheet2OilHours.singleKmValue)
        : null;
      const oilKmInterval = deriveOilKmInterval(sheet2Km ?? selectedOilKm);
      if (oilKmInterval != null) {
        oilKmIntervalByCode.set(code, oilKmInterval);
      }
      const oilLastCell = cOilLastChange != null ? gn(r, cOilLastChange) : null;
      if (oilLastCell != null && oilLastCell > 0) {
        oilBaselineByCode.set(code, oilLastCell);
      }
      const projectId =
        projectIdByKey.get(norm(projNameText)) ??
        matchProjectId(master, projNameText || null, projCodeText || null);
      const sectorId = matchSectorId(master, projectId, secNameText || null);
      const snapshot = buildImportedSnapshot(
        { projectName: projNameText, projectCode: projCodeText, sectorName: secNameText },
        effectiveLayout,
        { projectId, sectorId }
      );

      parsed.push({
        rowNo: i + 1,
        code,
        projName: projNameText,
        secName: secNameText,
        data: {
          date,
          endMeter: gn(r, cEnd),
          operatingHours: gn(r, cHours),
          diesel: gn(r, cDiesel),
          productivityType: prodIsCount ? null : prodCell || null,
          productivityCount: prodCountCell ?? (prodIsCount ? prodNumber : null),
          condition: cond,
          conditionNote: condNote || null,
          notes: g(r, cNotes) || null,
          ...(snapshot ?? {}),
        },
      });
    }

    if (titleDateUsed > 0 && titleDate) {
      result.warnings.push(
        `تم استخدام تاريخ الشيت (${titleDate.toISOString().slice(0, 10)}) لـ ${titleDateUsed} صف خلية تاريخه فاضية.`
      );
    }
    if (skippedNoDate.length > 0) {
      result.warnings.push(
        `معدات لم تُستورد لعدم وجود تاريخ صالح (لن تظهر في النظام): ${skippedNoDate
          .slice(0, 15)
          .join("، ")}${skippedNoDate.length > 15 ? "…" : ""}`
      );
    }

    await resolveEquipmentBatch(
      parsed.map((p) => p.code),
      eqCache,
      equipNameByCode,
      equipSerialByCode
    );
    for (const p of parsed) rememberMeta(p.code, p.projName, p.secName);

    // مواءمة مواعيد الصيانة مع عمودي «الساعة» و«الكيلو» في SHEET2 ديناميكيًا:
    // - «الساعة» = فترة تغيير الزيت بالساعات (150 تبقى 150، و2500 تبقى 2500)
    // - «الكيلو» = فترة تغيير الزيت بالكيلومترات (مثلاً 5000)
    // - فترة تغيير فلتر الزيت = نفس القيمة × 2 في الوحدتين (150 → 300، 2500 → 5000)
    // تُحدَّث كل مواعيد الزيت/الفلتر في نفس الوحدة الموجودة للمعدة (بأي اسم مكافئ)
    // حتى لا يبقى موعد قديم بفترة أصغر ويتغلب على القيمة المستوردة.
    // لو الاسم المفضل «زيت محرك» مستخدم بالفعل بوحدة أخرى، نستخدم اسمًا بديلًا
    // (زيت محرك (ساعة) / زيت محرك (كم)) لأن القيد الفريد (equipmentId, partName).
    const OIL_PART_NAME = "زيت محرك";
    const FILTER_PART_NAME = "فلتر زيت";
    const OIL_HOURS_FALLBACK_NAME = "زيت محرك (ساعة)";
    const OIL_KM_FALLBACK_NAME = "زيت محرك (كم)";
    const FILTER_HOURS_FALLBACK_NAME = "فلتر زيت (ساعة)";
    const FILTER_KM_FALLBACK_NAME = "فلتر زيت (كم)";
    const OIL_SCHEDULE_NOTE = "فترة زيت المحرك مستوردة من SHEET2 (عمود الساعة)";
    const FILTER_SCHEDULE_NOTE = "فترة فلتر الزيت مستوردة من SHEET2 (عمود الساعة × 2)";
    const OIL_KM_SCHEDULE_NOTE = "فترة زيت المحرك مستوردة من SHEET2 (عمود الكيلو)";
    const FILTER_KM_SCHEDULE_NOTE = "فترة فلتر الزيت مستوردة من SHEET2 (عمود الكيلو × 2)";
    let oilScheduleTouched = 0;
    let filterScheduleTouched = 0;
    let oilKmScheduleTouched = 0;
    let filterKmScheduleTouched = 0;
    {
      const hoursCodes = [...oilHoursIntervalByCode.keys()].filter((c) => eqCache.has(c));
      const kmCodes = [...oilKmIntervalByCode.keys()].filter((c) => eqCache.has(c));
      const codesWithInterval = [...new Set([...hoursCodes, ...kmCodes])];
      const oilEqIds = [...new Set(codesWithInterval.map((c) => eqCache.get(c)!))];
      if (oilEqIds.length > 0) {
        const existingSchedules = await prisma.partSchedule.findMany({
          where: { equipmentId: { in: oilEqIds } },
          select: { id: true, equipmentId: true, partName: true, interval: true, unit: true },
        });
        const isHourUnit = (unit: string | null | undefined) => String(unit ?? "").includes("ساع");
        const isKmUnit = (unit: string | null | undefined) => {
          const u = norm(String(unit ?? ""));
          return u === norm("كم") || u.includes("كيلو");
        };
        const pickPartName = (used: Set<string>, preferred: string, fallback: string) => {
          if (!used.has(norm(preferred))) {
            used.add(norm(preferred));
            return preferred;
          }
          if (!used.has(norm(fallback))) {
            used.add(norm(fallback));
            return fallback;
          }
          let n = 2;
          while (used.has(norm(`${fallback} ${n}`))) n++;
          const name = `${fallback} ${n}`;
          used.add(norm(name));
          return name;
        };
        const ops: Promise<unknown>[] = [];
        for (const code of codesWithInterval) {
          const equipmentId = eqCache.get(code)!;
          const mine = existingSchedules.filter((s) => s.equipmentId === equipmentId);
          const usedNames = new Set(mine.map((s) => norm(s.partName)));
          const targets: {
            interval: number;
            partName: string;
            unit: "ساعة" | "كم";
            note: string;
            matches: (s: (typeof mine)[number]) => boolean;
            touched: () => void;
          }[] = [];
          const raw = oilHoursIntervalByCode.get(code);
          const oilInterval = deriveOilHoursInterval(raw);
          if (oilInterval != null) {
            targets.push({
              interval: oilInterval,
              partName: pickPartName(usedNames, OIL_PART_NAME, OIL_HOURS_FALLBACK_NAME),
              unit: "ساعة",
              note: OIL_SCHEDULE_NOTE,
              matches: (s) => isHourUnit(s.unit) && isEngineOilPart(s.partName),
              touched: () => {
                oilScheduleTouched++;
              },
            });
            const filterInterval = deriveFilterHoursInterval(raw);
            if (filterInterval != null) {
              targets.push({
                interval: filterInterval,
                partName: pickPartName(usedNames, FILTER_PART_NAME, FILTER_HOURS_FALLBACK_NAME),
                unit: "ساعة",
                note: FILTER_SCHEDULE_NOTE,
                matches: (s) => isHourUnit(s.unit) && isOilFilterPart(s.partName),
                touched: () => {
                  filterScheduleTouched++;
                },
              });
            }
          }
          const rawKm = oilKmIntervalByCode.get(code);
          const oilKmInterval = deriveOilKmInterval(rawKm);
          if (oilKmInterval != null) {
            targets.push({
              interval: oilKmInterval,
              partName: pickPartName(usedNames, OIL_PART_NAME, OIL_KM_FALLBACK_NAME),
              unit: "كم",
              note: OIL_KM_SCHEDULE_NOTE,
              matches: (s) => isKmUnit(s.unit) && isEngineOilPart(s.partName),
              touched: () => {
                oilKmScheduleTouched++;
              },
            });
            const filterKmInterval = deriveFilterKmInterval(rawKm);
            if (filterKmInterval != null) {
              targets.push({
                interval: filterKmInterval,
                partName: pickPartName(usedNames, FILTER_PART_NAME, FILTER_KM_FALLBACK_NAME),
                unit: "كم",
                note: FILTER_KM_SCHEDULE_NOTE,
                matches: (s) => isKmUnit(s.unit) && isOilFilterPart(s.partName),
                touched: () => {
                  filterKmScheduleTouched++;
                },
              });
            }
          }
          for (const target of targets) {
            const rows = mine.filter(target.matches);
            if (rows.length === 0) {
              ops.push(
                prisma.partSchedule
                  .create({
                    data: {
                      equipmentId,
                      partName: target.partName,
                      interval: target.interval,
                      unit: target.unit,
                      notes: target.note,
                    },
                  })
                  .then(target.touched)
                  .catch(() => {
                    // اسم مستخدم بالفعل (سباق استيراد) — نتجاهل بأمان بدون كسر الاستيراد
                  })
              );
              continue;
            }
            for (const row of rows) {
              if (row.interval === target.interval) continue;
              ops.push(
                prisma.partSchedule
                  .update({ where: { id: row.id }, data: { interval: target.interval } })
                  .then(target.touched)
                  .catch(() => {})
              );
            }
          }
        }
        for (const c of chunk(ops, 20)) await Promise.all(c);
      }
    }
    if (oilScheduleTouched > 0) {
      result.warnings.push(
        `تم ضبط فترة تغيير زيت المحرك لـ ${oilScheduleTouched} موعد من عمود «الساعة» في SHEET2 (الفترة = القيمة كما هي).`
      );
    }
    if (filterScheduleTouched > 0) {
      result.warnings.push(
        `تم ضبط فترة تغيير فلتر الزيت لـ ${filterScheduleTouched} موعد من عمود «الساعة» في SHEET2 (الفترة = القيمة × 2).`
      );
    }
    if (oilKmScheduleTouched > 0) {
      result.warnings.push(
        `تم ضبط فترة تغيير زيت المحرك بالكيلومترات لـ ${oilKmScheduleTouched} موعد من عمود «الكيلو» في SHEET2 (الفترة = القيمة كما هي).`
      );
    }
    if (filterKmScheduleTouched > 0) {
      result.warnings.push(
        `تم ضبط فترة تغيير فلتر الزيت بالكيلومترات لـ ${filterKmScheduleTouched} موعد من عمود «الكيلو» في SHEET2 (الفترة = القيمة × 2).`
      );
    }

    // أساس التنبيه من الشيت: «اَخر عداد تغيير زيت» بيتسجل كآخر تغيير معروف
    // للمعدة، فيبقى التنبيه مطابق للشيت حتى قبل استيراد أوامر الصيانة.
    // لو الأوامر المستوردة فيها تغيير أحدث، السيستم بيفضّل الأحدث.
    const OIL_TYPE = "زيت محرك";
    let oilBaselineTouched = 0;
    if (oilBaselineByCode.size > 0) {
      const codesWithBaseline = [...oilBaselineByCode.keys()].filter((c) => eqCache.has(c));
      const ops: Promise<unknown>[] = [];
      for (const code of codesWithBaseline) {
        const equipmentId = eqCache.get(code)!;
        const meter = oilBaselineByCode.get(code)!;
        const interval = deriveOilHoursInterval(oilHoursIntervalByCode.get(code));
        const nextDue = meter + (interval ?? 150);
        ops.push(
          prisma.oilSchedule
            .upsert({
              where: { equipmentId_oilType: { equipmentId, oilType: OIL_TYPE } },
              create: {
                equipmentId,
                oilType: OIL_TYPE,
                lastChangeMeter: meter,
                intervalHours: interval ?? 150,
                warningBeforeHours: 10,
                nextDueMeter: nextDue,
              },
              update: {
                lastChangeMeter: meter,
                ...(interval != null
                  ? { intervalHours: interval, nextDueMeter: nextDue }
                  : {}),
              },
            })
            .then(() => {
              oilBaselineTouched++;
            })
            .catch(() => {
              /* لا نكسر الاستيراد لو الرقم غلط */
            })
        );
      }
      for (const c of chunk(ops, 20)) await Promise.all(c);
    }
    if (oilBaselineTouched > 0) {
      result.warnings.push(
        `تم استيراد «آخر عداد تغيير زيت» لـ ${oilBaselineTouched} معدة من شيت اليومية (أساس تنبيهات الزيت).`
      );
    }

    // مزامنة فترة الزيت مع سجلات oilSchedules الموجودة (حتى لو مفيش «آخر عداد»
    // في الشيت) عشان الفترة تفضل ديناميكية في كل شاشات النظام.
    let oilHoursRowTouched = 0;
    {
      const codesWithInterval = [...oilHoursIntervalByCode.keys()].filter((c) => eqCache.has(c));
      const eqIdsWithInterval = [...new Set(codesWithInterval.map((c) => eqCache.get(c)!))];
      if (eqIdsWithInterval.length > 0) {
        const existingOil = await prisma.oilSchedule.findMany({
          where: { equipmentId: { in: eqIdsWithInterval } },
          select: { id: true, equipmentId: true, oilType: true, lastChangeMeter: true, intervalHours: true },
        });
        const ops: Promise<unknown>[] = [];
        for (const row of existingOil) {
          if (!isEngineOilPart(row.oilType)) continue;
          const code = codesWithInterval.find((c) => eqCache.get(c) === row.equipmentId);
          if (!code) continue;
          const interval = deriveOilHoursInterval(oilHoursIntervalByCode.get(code));
          if (interval == null || row.intervalHours === interval) continue;
          ops.push(
            prisma.oilSchedule
              .update({
                where: { id: row.id },
                data: { intervalHours: interval, nextDueMeter: row.lastChangeMeter + interval },
              })
              .then(() => {
                oilHoursRowTouched++;
              })
              .catch(() => {})
          );
        }
        for (const c of chunk(ops, 20)) await Promise.all(c);
      }
    }
    if (oilHoursRowTouched > 0) {
      result.warnings.push(
        `تم تحديث فترة الزيت المحفوظة لـ ${oilHoursRowTouched} معدة لتطابق عمود «الساعة» في SHEET2.`
      );
    }

    // آخر صف داخل الملف بنفس (التاريخ + المعدة) بغلب
    const byKey = new Map<string, DlRow>();
    for (const p of parsed) byKey.set(dayKey(p.data.date, eqCache.get(p.code)!), p);
    const rows = [...byKey.values()];

    const eqIds = [...new Set(rows.map((p) => eqCache.get(p.code)!))];
    const dates = [...new Set(rows.map((p) => p.data.date))];
    const existing = await prisma.dailyLog.findMany({
      where: { equipmentId: { in: eqIds }, date: { in: dates } },
      select: {
        id: true,
        date: true,
        equipmentId: true,
        endMeter: true,
        operatingHours: true,
        diesel: true,
        productivityType: true,
        productivityCount: true,
        condition: true,
        conditionNote: true,
        notes: true,
        projectId: true,
        projectCode: true,
        projectName: true,
        sectorId: true,
        sectorName: true,
        contextSource: true,
        userId: true,
      },
    });
    const exMap = new Map(existing.map((e) => [dayKey(e.date, e.equipmentId), e]));

    const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
    // السجل المستورد بيتنسب للمستخدم اللي رفع الملف — فلو كان مسجل باسم
    // مستخدم تاني أو بدون مستخدم (استيراد قديم) بيتحدّث لاسم الرافع.
    const unchanged = (ex: (typeof existing)[number], d: DlRow["data"]) =>
      (userId == null || ex.userId === userId) &&
      same(ex.endMeter, d.endMeter) &&
      same(ex.operatingHours, d.operatingHours) &&
      same(ex.diesel, d.diesel) &&
      same(ex.productivityType, d.productivityType) &&
      same(ex.productivityCount, d.productivityCount) &&
      same(ex.condition, d.condition) &&
      same(ex.conditionNote, d.conditionNote) &&
      same(ex.notes, d.notes) &&
      // Snapshot is compared only when the workbook actually provided columns.
      ("contextSource" in d
        ? same(ex.projectId, d.projectId) &&
          same(ex.projectCode, d.projectCode) &&
          same(ex.projectName, d.projectName) &&
          same(ex.sectorId, d.sectorId) &&
          same(ex.sectorName, d.sectorName) &&
          same(ex.contextSource, d.contextSource)
        : true);

    const creates: DlRow[] = [];
    const updates: { id: number; data: DlRow["data"] }[] = [];
    for (const p of rows) {
      const ex = exMap.get(dayKey(p.data.date, eqCache.get(p.code)!));
      if (!ex) creates.push(p);
      else if (!unchanged(ex, p.data)) updates.push({ id: ex.id, data: p.data });
      else result.updated++;
    }

    // If the sheet has no project/sector columns, never touch an existing
    // stored snapshot (nothing legitimate to replace it with).
    const updateData = (d: DlRow["data"]) => {
      if (layout.hasProject || layout.hasSector) return d;
      const copy = { ...d };
      delete copy.projectId;
      delete copy.projectCode;
      delete copy.projectName;
      delete copy.sectorId;
      delete copy.sectorName;
      delete copy.contextSource;
      return copy;
    };

    for (const c of chunk(creates, 500)) {
      const res = await prisma.dailyLog.createMany({
        // الاستيراد بيتعامل مع البيانات كأنها مدخلة من المستخدم اللي رفع الملف
        data: c.map((p) => ({
          ...p.data,
          equipmentId: eqCache.get(p.code)!,
          ...(userId ? { userId } : {}),
        })),
        skipDuplicates: true,
      });
      result.created += res.count;
    }
    if (creates.length > 0) {
      // createMany لا يُرجع المعرّفات — نعيد جلب السجلات بالمفتاح (التاريخ + المعدة) لتتبّع الاستيراد
      const newKeys = new Set(creates.map((p) => dayKey(p.data.date, eqCache.get(p.code)!)));
      const made = await prisma.dailyLog.findMany({
        where: { equipmentId: { in: eqIds }, date: { in: dates } },
        select: { id: true, date: true, equipmentId: true },
      });
      createdIds.push(...made.filter((m) => newKeys.has(dayKey(m.date, m.equipmentId))).map((m) => m.id));
    }
    for (const c of chunk(updates, 100)) {
      await prisma.$transaction(
        c.map((u) =>
          prisma.dailyLog.update({
            where: { id: u.id },
            data: { ...updateData(u.data), ...(userId ? { userId } : {}) },
          })
        )
      );
      result.updated += c.length;
    }
  } else if (entity === "maintenance") {
    const legacy = headers.some((c) => norm(c) === "الصنف");

    interface PendingOrder {
      key: string;
      rowNo: number;
      workOrderNo: number | null;
      date: Date;
      endDate: Date | null;
      code: string;
      projName: string | null;
      secName: string | null;
      projectCode: string | null;
      orderType: string | null;
      maintenanceType: string | null;
      workshop: string | null;
      meterReading: number | null;
      kmMeter: number | null;
      status: WorkStatus;
      workType: WorkType;
      description: string | null;
      action: string | null;
      notes: string | null;
      parts: { name: string; code: string | null; qty: number | null; notes: string | null }[];
    }

    const pending = new Map<string, PendingOrder>();

    for (let i = dataStart; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.every((c) => str(c) === "")) continue;
      const rowNo = i + 1;

      let parsed: PendingOrder;
      if (legacy) {
        // صيغة الشيت القديم (Sheet3): ترتيب أعمدة ثابت
        const workOrderNo = numOrNull(r[0]);
        const date = parseDate(r[1]);
        const code = str(r[4]);
        if (!date || !code) {
          pushErr(rowNo, !date ? "التاريخ غير صالح" : "كود المعدة مطلوب");
          continue;
        }
        const maintType = str(r[10]) || null;
        parsed = {
          key: workOrderNo != null ? `wo:${workOrderNo}` : `row:${rowNo}`,
          rowNo,
          workOrderNo,
          date,
          endDate: parseDate(r[9]),
          code,
          projName: str(r[3]) || null,
          secName: str(r[5]) || null,
          projectCode: str(r[3]) ? String(str(r[3])).trim().slice(0, 2) : null,
          orderType: str(r[2]) || null,
          maintenanceType: maintType,
          workshop: str(r[8]) || null,
          meterReading: numOrNull(r[6]),
          kmMeter: numOrNull(r[7]),
          status: workStatusOf(r[13]) ?? "NEW",
          workType: workTypeOf(maintType),
          description: str(r[11]) || null,
          action: str(r[12]) || null,
          notes: str(r[16]) || null,
          parts: str(r[19])
            ? [{ name: str(r[19]), code: str(r[22]) || null, qty: numOrNull(r[23]), notes: str(r[26]) || null }]
            : [],
        };
      } else {
        const cWo = col(["رقم أمر الشغل", "رقم امر الشغل"]);
        const cM = col(["م", "رقم", "الرقم", "التسلسل"]); // عمود الترقيم التلقائي
        const cDate = col(["التاريخ"]);
        const cEnd = col(["تاريخ الانتهاء"]);
        const cCode = col(["كود المعدة", "الكود"]);
        const cOrderType = col(["نوع الأمر", "نوع امر الشغل"]);
        const cMaintType = col(["نوع الصيانة"]);
        const cWorkshop = col(["الورشة"]);
        const cMeter = col(["العداد"]);
        const cKm = col(["كم العداد", "عداد الكياومترات", "عداد الكيلو مترات", "الكياومترات"]);
        const cStatus = col(["الحالة"]);
        const cWorkType = col(["نوع العمل"]);
        const cDesc = col(["وصف العطل"]);
        const cAction = col(["الإجراء"]);
        const cNotes = col(["ملاحظات"]);
        const cParts = col(["الأصناف"]);
        // شكل التصدير الجديد: الصنف والكمية في أعمدة منفصلة، وكل صف يحمل صنفًا واحدًا
        const cPartName = col(["اسم الصنف"]);
        const cPartCode = col(["كود الصنف"]);
        const cPartQty = col(["كمية الصنف"]);
        const cPartNotes = col(["ملاحظات الصنف"]);
        const cProj = col(["المشروع", "المشروع:"]);
        const cSec = col(["القطاع"]);
        if (cDate == null) {
          fail(
            `الشيت «${chosen.name}» مش جدول أوامر شغل — مفيش عمود «التاريخ». الملف فيه الشيتات: ${sheets
              .map((s) => s.name)
              .join("، ")} — اختر شيت سجل الصيانة (زي Sheet3) من قائمة الشيتات.`,
            400
          );
        }

        const workOrderNo = cWo != null ? gn(r, cWo) : (cM != null ? numOrNull(r[cM]) : null);
        const date = cDate != null ? parseDate(r[cDate]) : null;
        const code = g(r, cCode);
        if (!date || !code) {
          pushErr(rowNo, !date ? "التاريخ غير صالح" : "كود المعدة مطلوب");
          continue;
        }
        const maintType = g(r, cMaintType);
        const projName = g(r, cProj) || null;
        const secName = g(r, cSec) || null;
        // كود المشروع = أول رقمين من اسم المشروع (من الشمال)
        const projectCode = projName ? String(projName).trim().slice(0, 2) : null;
        parsed = {
          key: workOrderNo != null ? `wo:${workOrderNo}` : `row:${rowNo}`,
          rowNo,
          workOrderNo,
          date,
          endDate: cEnd != null ? parseDate(r[cEnd]) : null,
          code,
          projName,
          secName,
          projectCode,
          orderType: g(r, cOrderType) || null,
          maintenanceType: maintType || null,
          workshop: g(r, cWorkshop) || null,
          meterReading: gn(r, cMeter),
          kmMeter: gn(r, cKm),
          status: workStatusOf(g(r, cStatus)) ?? "NEW",
          workType: workTypeOf(g(r, cWorkType) || maintType),
          description: g(r, cDesc) || null,
          action: g(r, cAction) || null,
          notes: g(r, cNotes) || null,
          parts: (() => {
            const partName = g(r, cPartName);
            if (partName) {
              return [{
                name: partName,
                code: g(r, cPartCode) || null,
                qty: gn(r, cPartQty),
                notes: g(r, cPartNotes) || null,
              }];
            }
            return parsePartsCell(g(r, cParts));
          })(),
        };
      }

      const existingOrder = pending.get(parsed.key);
      if (existingOrder) {
        if (parsed.parts.length > 0) existingOrder.parts.push(...parsed.parts);
        continue;
      }
      pending.set(parsed.key, parsed);
    }

    const orders = [...pending.values()];
    await resolveEquipmentBatch(
      orders.map((o) => o.code),
      eqCache
    );

    const woNos = orders.map((o) => o.workOrderNo).filter((n): n is number => n != null);
    const existingOrders =
      woNos.length > 0
        ? await prisma.maintenance.findMany({
            where: { workOrderNo: { in: woNos } },
            select: {
              id: true,
              workOrderNo: true,
              date: true,
              endDate: true,
              equipment: { select: { code: true } },
              workType: true,
              orderType: true,
              maintenanceType: true,
              workshop: true,
              meterReading: true,
              kmMeter: true,
              status: true,
              description: true,
              action: true,
              notes: true,
              projectId: true,
              sectorId: true,
              projectCode: true,
              projectName: true,
              sectorName: true,
              equipmentCode: true,
              equipmentName: true,
              contextSource: true,
              workParts: { select: { name: true, code: true, qty: true, notes: true }, orderBy: { id: "asc" } },
            },
          })
        : [];
    const exWo = new Map(existingOrders.map((e) => [e.workOrderNo!, e]));

    const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
    const eqMeta = new Map<number, { code: string; name: string; projectId: number | null; sectorId: number | null; projectCode: string | null; projectName: string | null; sectorName: string | null }>();
    const eqIdsUsed = [...new Set(orders.map((o) => eqCache.get(o.code)).filter((id): id is number => id != null))];
    if (eqIdsUsed.length > 0) {
      const eqRows = await prisma.equipment.findMany({
        where: { id: { in: eqIdsUsed } },
        select: {
          id: true,
          code: true,
          name: true,
          projectId: true,
          sectorId: true,
          project: { select: { code: true, name: true } },
          sector: { select: { name: true } },
        },
      });
      for (const e of eqRows) {
        eqMeta.set(e.id, {
          code: e.code,
          name: e.name,
          projectId: e.projectId ?? null,
          sectorId: e.sectorId ?? null,
          projectCode: e.project?.code ?? null,
          projectName: e.project?.name ?? null,
          sectorName: e.sector?.name ?? null,
        });
      }
    }

    const orderUnchanged = (ex: (typeof existingOrders)[number], o: PendingOrder) => {
      const eq = ex.workParts.map((p) => ({ name: p.name, code: p.code, qty: p.qty, notes: p.notes }));
      const op = o.parts.map((p) => ({ name: p.name, code: p.code, qty: p.qty, notes: p.notes }));
      const meta = eqMeta.get(eqCache.get(o.code)!);
      const expectedProjectId = meta?.projectId ?? null;
      const expectedSectorId = meta?.sectorId ?? null;
      const expectedProjectCode = meta?.projectCode ?? o.projectCode;
      const expectedProjectName = o.projName ?? meta?.projectName ?? null;
      const expectedSectorName = o.secName ?? meta?.sectorName ?? null;
      const expectedEquipmentCode = meta?.code ?? o.code;
      const expectedEquipmentName = meta?.name ?? null;
      const expectedContextSource = (meta?.projectId != null || meta?.sectorId != null) ? "SNAPSHOT" : "UNKNOWN";
      return (
        same(ex.date.toISOString().slice(0, 10), o.date.toISOString().slice(0, 10)) &&
        same(ex.endDate?.toISOString().slice(0, 10) ?? null, o.endDate?.toISOString().slice(0, 10) ?? null) &&
        ex.equipment.code === o.code &&
        ex.workType === o.workType &&
        same(ex.orderType, o.orderType) &&
        same(ex.maintenanceType, o.maintenanceType) &&
        same(ex.workshop, o.workshop) &&
        same(ex.meterReading, o.meterReading) &&
        same(ex.kmMeter, o.kmMeter) &&
        ex.status === o.status &&
        same(ex.description, o.description) &&
        same(ex.action, o.action) &&
        same(ex.notes, o.notes) &&
        same(ex.projectId, expectedProjectId) &&
        same(ex.sectorId, expectedSectorId) &&
        same(ex.projectCode, expectedProjectCode) &&
        same(ex.projectName, expectedProjectName) &&
        same(ex.sectorName, expectedSectorName) &&
        same(ex.equipmentCode, expectedEquipmentCode) &&
        same(ex.equipmentName, expectedEquipmentName) &&
        same(ex.contextSource, expectedContextSource) &&
        eq.length === op.length &&
        eq.every((p, i) => p.name === op[i].name && same(p.code, op[i].code) && same(p.qty, op[i].qty) && same(p.notes, op[i].notes))
      );
    };

    const saveOrder = async (order: PendingOrder) => {
      try {
        const equipmentId = eqCache.get(order.code)!;
        const meta = eqMeta.get(equipmentId);
        rememberMeta(order.code, order.projName, order.secName);
        const data = {
          workOrderNo: order.workOrderNo,
          date: order.date,
          endDate: order.endDate,
          equipmentId,
          workType: order.workType,
          orderType: order.orderType,
          maintenanceType: order.maintenanceType,
          workshop: order.workshop,
          meterReading: order.meterReading,
          kmMeter: order.kmMeter,
          status: order.status,
          description: order.description,
          action: order.action,
          notes: order.notes,
          projectId: meta?.projectId ?? null,
          sectorId: meta?.sectorId ?? null,
          projectCode: meta?.projectCode ?? order.projectCode,
          projectName: order.projName ?? meta?.projectName ?? null,
          sectorName: order.secName ?? meta?.sectorName ?? null,
          equipmentCode: meta?.code ?? order.code,
          equipmentName: meta?.name ?? null,
          contextSource: (meta?.projectId != null || meta?.sectorId != null) ? "SNAPSHOT" as const : "UNKNOWN" as const,
        };
        const ex = order.workOrderNo != null ? exWo.get(order.workOrderNo) : undefined;
        if (ex) {
          if (!orderUnchanged(ex, order)) {
            await prisma.maintenance.update({
              where: { id: ex.id },
              data: { ...data, workParts: { deleteMany: {}, create: order.parts } },
            });
          }
          result.updated++;
        } else {
          const made = await prisma.maintenance.create({
            data: { ...data, workParts: { create: order.parts } },
          });
          createdIds.push(made.id);
          result.created++;
        }
      } catch {
        pushErr(order.rowNo, "تعذّر حفظ أمر الشغل");
      }
    };
    for (const c of chunk(orders, 10)) {
      await Promise.all(c.map(saveOrder));
    }
  } else if (entity === "partschedules") {
    const cCode = col(["كود المعدة", "الكود"]);
    const cPart = col(["الصنف", "اسم الصنف"]);
    const cInterval = col(["الفترة"]);
    const cUnit = col(["الوحدة"]);
    const cNotes = col(["ملاحظات"]);

    interface PsRow {
      rowNo: number;
      code: string;
      partName: string;
      interval: number;
      unit: string;
      notes: string | null;
    }
    const byKey = new Map<string, PsRow>();
    for (let i = dataStart; i < allRows.length; i++) {
      const r = allRows[i];
      if (r.every((c) => str(c) === "")) continue;
      const code = g(r, cCode);
      const partName = g(r, cPart);
      const interval = gn(r, cInterval);
      if (!code || !partName || interval == null || interval <= 0) {
        pushErr(i + 1, "الكود والصنف والفترة مطلوبة");
        continue;
      }
      byKey.set(`${code}|${partName}`, {
        rowNo: i + 1,
        code,
        partName,
        interval,
        unit: g(r, cUnit) || "ساعة",
        notes: g(r, cNotes) || null,
      });
    }

    const rows = [...byKey.values()];
    await resolveEquipmentBatch(
      rows.map((p) => p.code),
      eqCache
    );

    const eqIds = [...new Set(rows.map((p) => eqCache.get(p.code)!))];
    const existing = await prisma.partSchedule.findMany({
      where: { equipmentId: { in: eqIds } },
      select: { id: true, equipmentId: true, partName: true },
    });
    const exMap = new Map(existing.map((e) => [`${e.equipmentId}|${e.partName}`, e.id]));

    const saveOne = async (p: PsRow) => {
      try {
        const equipmentId = eqCache.get(p.code)!;
        const exId = exMap.get(`${equipmentId}|${p.partName}`);
        const data = { interval: p.interval, unit: p.unit, notes: p.notes };
        if (exId) {
          await prisma.partSchedule.update({ where: { id: exId }, data });
          result.updated++;
        } else {
          const made = await prisma.partSchedule.create({ data: { equipmentId, partName: p.partName, ...data } });
          createdIds.push(made.id);
          result.created++;
        }
      } catch {
        pushErr(p.rowNo, "تعذّر حفظ موعد الصنف");
      }
    };
    for (const c of chunk(rows, 12)) {
      await Promise.all(c.map(saveOne));
    }
  } else {
    fail("لا يمكن استيراد هذا الجدول", 400);
  }

  await applyEqMeta();
  // تسجيل الاستيراد ليظهر في «سجل الشيتات» ويتمكّن المستخدم من حذف بيانات هذا الشيت لاحقًا
  await prisma.importLog.create({
    data: {
      entity,
      fileName: fileName || "—",
      sheetName: chosen.name,
      created: result.created,
      updated: result.updated,
      skipped: result.skipped,
      createdIds,
    },
  });
  return result;
}

const CLEARABLE: Record<Exclude<Entity, "users">, () => Promise<number>> = {
  projects: async () => (await prisma.project.deleteMany()).count,
  equipments: async () => (await prisma.equipment.deleteMany()).count,
  dailylogs: async () => (await prisma.dailyLog.deleteMany()).count,
  maintenance: async () => (await prisma.maintenance.deleteMany()).count,
  partschedules: async () => (await prisma.partSchedule.deleteMany()).count,
};

export async function clearEntity(entity: Entity) {
  if (entity === "users") fail("لا يمكن مسح جدول المستخدمين", 400);
  projectNameCache.clear();
  const count = await CLEARABLE[entity]();
  // سجلات الاستيراد الخاصة بهذا الجدول باتت بلا معنى بعد المسح الكامل
  await prisma.importLog.deleteMany({ where: { entity } });
  return { message: "تم مسح البيانات", deleted: count };
}

/**
 * Wipe all operational data in a single transaction.
 *
 * Order matters: leaf tables first, roots last. The previous version never
 * deleted ProjectSector, whose relations to Project and Sector are Restrict,
 * so sector/project deletion failed with a foreign-key error (P2003).
 * RepairOrder, NeedRequest and Fault reference ProjectSector with Restrict too,
 * so they must be removed before it. Users and equipment categories are kept.
 */
export async function clearAll() {
  projectNameCache.clear();
  const [
    workParts,
    repairParts,
    repairOrderEvents,
    needRequestItems,
    repairOrders,
    needRequests,
    faults,
    oilConsumptions,
    meterResets,
    dailyLogs,
    maintenance,
    oilSchedules,
    partSchedules,
    projectSectors,
    userProjects,
    equipmentAssignments,
    equipment,
    sectors,
    projects,
    auditLogs,
    importLogs,
  ] = await prisma.$transaction([
    prisma.workPart.deleteMany(),
    prisma.repairPart.deleteMany(),
    prisma.repairOrderEvent.deleteMany(),
    prisma.needRequestItem.deleteMany(),
    prisma.repairOrder.deleteMany(),
    prisma.needRequest.deleteMany(),
    prisma.fault.deleteMany(),
    prisma.oilConsumption.deleteMany(),
    prisma.meterReset.deleteMany(),
    prisma.dailyLog.deleteMany(),
    prisma.maintenance.deleteMany(),
    prisma.oilSchedule.deleteMany(),
    prisma.partSchedule.deleteMany(),
    prisma.projectSector.deleteMany(),
    prisma.userProject.deleteMany(),
    prisma.equipmentAssignment.deleteMany(),
    prisma.equipmentTransferRequest.deleteMany(),
    prisma.equipment.deleteMany(),
    prisma.sector.deleteMany(),
    prisma.project.deleteMany(),
    prisma.auditLog.deleteMany(),
    prisma.importLog.deleteMany(),
  ]);

  return {
    message: "تم مسح كل البيانات وإبقاء المستخدمين",
    deleted: {
      workParts: workParts.count,
      repairParts: repairParts.count,
      repairOrderEvents: repairOrderEvents.count,
      needRequestItems: needRequestItems.count,
      repairOrders: repairOrders.count,
      needRequests: needRequests.count,
      faults: faults.count,
      oilConsumptions: oilConsumptions.count,
      meterResets: meterResets.count,
      dailyLogs: dailyLogs.count,
      maintenance: maintenance.count,
      oilSchedules: oilSchedules.count,
      partSchedules: partSchedules.count,
      projectSectors: projectSectors.count,
      userProjects: userProjects.count,
      equipmentAssignments: equipmentAssignments.count,
      equipment: equipment.count,
      sectors: sectors.count,
      projects: projects.count,
      auditLogs: auditLogs.count,
      importLogs: importLogs.count,
    },
  };
}

export interface ImportLogRow {
  id: number;
  entity: Entity;
  fileName: string;
  sheetName: string;
  created: number;
  updated: number;
  skipped: number;
  createdAt: Date;
}

export async function listImports(): Promise<ImportLogRow[]> {
  const rows = await prisma.importLog.findMany({
    orderBy: { id: "desc" },
    take: 200,
    select: {
      id: true,
      entity: true,
      fileName: true,
      sheetName: true,
      created: true,
      updated: true,
      skipped: true,
      createdAt: true,
    },
  });
  return rows.map((r) => ({ ...r, entity: r.entity as Entity }));
}

export async function deleteImport(id: number): Promise<{ deleted: number; cascadeDeleted: number }> {
  const log = await prisma.importLog.findUnique({ where: { id } });
  if (!log) fail("سجل الاستيراد غير موجود", 404);

  const rawIds = Array.isArray(log.createdIds) ? log.createdIds : [];
  const ids = rawIds.filter((n): n is number => typeof n === "number");
  let deleted = 0;
  // السجلات المرتبطة اللي بتمسح مع السجلات الأساسية (Cascade) — تُعرض للمستخدم قبل التأكيد وبعده
  let cascadeDeleted = 0;

  // حذف على دفعات عشان استيراد ضخم (عشرات الآلاف) ما يكسّر حدود معاملات PostgreSQL
  const doDelete = async (del: (part: number[]) => Promise<{ count: number }>) => {
    let total = 0;
    for (const part of chunk(ids, 1000)) total += (await del(part)).count;
    return total;
  };

  if (ids.length > 0) {
    if (log.entity === "equipments") {
      // حذف المعدات بيمسح معها كل بياناتها المرتبطة تلقائيًا (سجل يومي، صيانة، أعطال، أوامر إصلاح، مواعيد، عدادات)
      const [dailyLogs, maintenance, faults, repairOrders, partSchedules, oilSchedules, meterResets] =
        await Promise.all([
          prisma.dailyLog.count({ where: { equipmentId: { in: ids } } }),
          prisma.maintenance.count({ where: { equipmentId: { in: ids } } }),
          prisma.fault.count({ where: { equipmentId: { in: ids } } }),
          prisma.repairOrder.count({ where: { equipmentId: { in: ids } } }),
          prisma.partSchedule.count({ where: { equipmentId: { in: ids } } }),
          prisma.oilSchedule.count({ where: { equipmentId: { in: ids } } }),
          prisma.meterReset.count({ where: { equipmentId: { in: ids } } }),
        ]);
      cascadeDeleted =
        dailyLogs + maintenance + faults + repairOrders + partSchedules + oilSchedules + meterResets;
      deleted = await doDelete((part) => prisma.equipment.deleteMany({ where: { id: { in: part } } }));
    } else if (log.entity === "projects") {
      // حذف المشاريع بيمسح القطاعات التابعة لها — والمعدات المرتبطة تفقد الربط فقط (SetNull)
      cascadeDeleted = await prisma.sector.count({ where: { projectId: { in: ids } } });
      deleted = await doDelete((part) => prisma.project.deleteMany({ where: { id: { in: part } } }));
      projectNameCache.clear();
    } else if (log.entity === "dailylogs") {
      deleted = await doDelete((part) => prisma.dailyLog.deleteMany({ where: { id: { in: part } } }));
    } else if (log.entity === "maintenance") {
      // الأصناف المرتبطة بأمر الشغل بتحذف معه تلقائيًا (Cascade)
      cascadeDeleted = await prisma.workPart.count({ where: { maintenanceId: { in: ids } } });
      deleted = await doDelete((part) => prisma.maintenance.deleteMany({ where: { id: { in: part } } }));
    } else if (log.entity === "partschedules") {
      deleted = await doDelete((part) => prisma.partSchedule.deleteMany({ where: { id: { in: part } } }));
    }
  }

  await prisma.importLog.delete({ where: { id } });
  return { deleted, cascadeDeleted };
}

export interface ManagersProjectsSyncResult {
  fetched: number;
  created: number;
  updated: number;
  unchanged: number;
  sectors: ManagersSectorsSyncSummary;
}

export interface ManagersSectorsSyncSummary {
  created: number;
  linked: number;
  unchanged: number;
  skipped: number;
  stale: number;
  error: string | null;
}

/**
 * جلب مشاريع نظام المدرين — ملغى.
 * المشاريع تُستورد الآن من شيت Excel (تبويب اليوم) فقط.
 * تُحتفظ بالدالة للمرجع؛ أي استدعاء مباشر يُرجع خطأ 410.
 */
export async function syncProjectsFromManagers(): Promise<ManagersProjectsSyncResult> {
  throw new ManagersApiError(
    "هذه الخدمة ملغاة: المشاريع لا تُجلب من نظام المدرين بعد الآن. يُستورد المشروع من ملف Excel (تبويب اليوم) فقط.",
    410
  );
}

/**
 * مزامنة تلقائية لمشاريع نظام المدرين — ملغاة.
 * المشاريع تُستورد من شيت Excel (تبويب اليوم) فقط، ولا يوجد جلب تلقائي من نظام المدرين.
 */
export function startProjectsAutoSync(): void {
  // لا شيء: خدمة جلب المشاريع من نظام المدرين ملغاة.
  console.log("[projects-sync] ملغاة — المشاريع تُستورد من ملف Excel (تبويب اليوم) فقط.");
}

export async function stats() {
  const [projects, sectors, equipment, dailyLogs, maintenance, workParts, partSchedules, faults, users] =
    await Promise.all([
      prisma.project.count(),
      prisma.sector.count(),
      prisma.equipment.count(),
      prisma.dailyLog.count(),
      prisma.maintenance.count(),
      prisma.workPart.count(),
      prisma.partSchedule.count(),
      prisma.fault.count(),
      prisma.user.count(),
    ]);
  return {
    projects,
    sectors,
    equipment,
    dailyLogs,
    maintenance,
    workParts,
    partSchedules,
    faults,
    users,
  };
}

/** مسار قالب BaseTemplate.xlsm (نفس مصنف SIDI BARANI NEW.xlsm بنفس VBA) مع دعم التشغيل من مجلد backend أو جذر المستودع أو Vercel. */
function resolveBaseTemplatePath(): string | null {
  const rel = path.join("templates", "BaseTemplate.xlsm");
  const candidates = [
    path.join(process.cwd(), rel),
    path.join(process.cwd(), "backend", rel),
    path.resolve(__dirname, "..", "..", "..", rel),
    path.resolve(__dirname, "..", "..", "templates", "BaseTemplate.xlsm"),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // تجاهل مسار غير قابل للوصول
    }
  }
  return null;
}

/** تحويل تاريخ (UTC midnight من Prisma @db.Date) إلى رقم تاريخ Excel 1900. */
function toExcelSerial(date: Date): number {
  const utc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.round((utc - Date.UTC(1899, 11, 30)) / 86_400_000);
}

type SheetCell = XLSX.CellObject & { s?: unknown };

/** كتابة قيمة في خلية مع الحفاظ على تنسيق الخلية الموجود في القالب. */
function putCell(ws: XLSX.WorkSheet, r: number, c: number, value: unknown): void {
  const addr = XLSX.utils.encode_cell({ r, c });
  const prev = ws[addr] as SheetCell | undefined;
  if (value === null || value === undefined || value === "") {
    // خلية فاضية: لا نمسح التنسيق (الحدود/التعبئة) حتى يظل الشكل مثل القالب
    if (prev && prev.s) ws[addr] = { t: "s", v: "", s: prev.s } as XLSX.CellObject;
    else delete ws[addr];
    return;
  }
  ws[addr] = {
    t: typeof value === "number" ? "n" : "s",
    v: value as string | number,
    ...(prev && prev.s ? { s: prev.s } : {}),
  } as XLSX.CellObject;
}

/** تفريغ صفوف قديمة من القالب؛ keepStyle يحافظ على تنسيق الخلايا (شيتات التقارير). */
function clearSheetRange(ws: XLSX.WorkSheet, fromRow: number, toRow: number, maxCol: number, keepStyle = true): void {
  for (let r = fromRow; r <= toRow; r++) {
    for (let c = 0; c <= maxCol; c++) {
      if (keepStyle) {
        putCell(ws, r, c, "");
      } else {
        delete ws[XLSX.utils.encode_cell({ r, c })];
      }
    }
  }
}

/**
 * تصدير مشروع كملف XLSM بنفس هيكل وVBA مصنف SIDI BARANI NEW.xlsm:
 * - Sheet2: كل السجلات اليومية (17 عمود: م، كود المعدة، الصلاحية، ساعات التشغيل،
 *   عداد الساعات، عداد الكياومترات، اسم السائق 100/200، السولار، الانتاجية،
 *   الملاحظات، الساعة، الكيلو، المشروع، التاريخ، القطاع) — مصدر شيت day.
 * - Sheet3: كل أوامر الشغل + أصنافها (A..Q بيانات الأمر، R..AB صفوف الأصناف) — مصدر شيت work.
 * - day: واجهة اليوم التالي جاهزة للتسجيل (كما في الملف المرجعي).
 * - work/Sheet4/HELP/الشيتات البيانية وVBA تبقى كما في القالب.
 */
export async function exportProjectToXlsm(projectId: number): Promise<{ buffer: Buffer; filename: string }> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) throw Object.assign(new Error("المشروع غير موجود"), { status: 404 });

  const templatePath = resolveBaseTemplatePath();
  let workbook: XLSX.WorkBook;
  if (templatePath) {
    workbook = XLSX.readFile(templatePath, { bookVBA: true, cellStyles: true });
  } else {
    // القالب غير موجود (نقص نشر) — لا نعيد ملفًا فارغًا بصمت بل نكمل بمصنف بسيط
    workbook = XLSX.utils.book_new();
    for (const sheetName of ["day", "work", "Sheet2", "Sheet3"]) {
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), sheetName);
    }
  }

  const [logs, orders, equipments] = await Promise.all([
    prisma.dailyLog.findMany({
      where: { projectId },
      include: { equipment: { include: { project: true, sector: true } } },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    prisma.maintenance.findMany({
      where: { projectId },
      include: { equipment: { include: { sector: true } }, workParts: { orderBy: { id: "asc" } } },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    prisma.equipment.findMany({
      where: { projectId },
      include: { sector: true },
      orderBy: [{ serialNumber: "asc" }, { code: "asc" }],
    }),
  ]);

  const schedules = equipments.length
    ? await prisma.partSchedule.findMany({
        where: { equipmentId: { in: equipments.map((e) => e.id) } },
        select: { equipmentId: true, partName: true, interval: true, unit: true },
        orderBy: { id: "asc" },
      })
    : [];

  // مواعيد تغيير الزيت لكل معدة (ساعة / كيلو) — أعمدة M وN في شيت day/Sheet2
  const oilByEq = new Map<number, { hours: number | null; km: number | null }>();
  for (const s of schedules) {
    // زيت المحرك فقط — «فلتر زيت» لا يجب أن يكتب فوق فترة الزيت في أعمدة M/N
    if (!isEngineOilPart(s.partName)) continue;
    const unit = norm(s.unit);
    const cur = oilByEq.get(s.equipmentId) ?? { hours: null, km: null };
    if (unit.includes("كيلو") || unit === norm("كم")) cur.km = s.interval;
    else cur.hours = s.interval;
    oilByEq.set(s.equipmentId, cur);
  }

  const fmtCond = (c: string | null | undefined) => (c ? CONDITION_AR[c] ?? c : "");
  const projectDigits = (project.code ?? "").replace(/\D/g, "");
  const projectBase = projectDigits ? Number.parseInt(projectDigits, 10) * 1_000_000 : 0;
  const recordNoOf = (log: { id: number; projectCode: string | null }) =>
    dailyLogRecordNo({ id: log.id, projectCode: log.projectCode ?? project.code });

  // اسم القطاع من لقطة السجل أولًا ثم من علاقة المعدة
  const sectorNameOf = (snap: string | null | undefined, eqSector?: { name: string } | null) =>
    snap || eqSector?.name || "";

  // ===== Sheet2: السجلات اليومية (المصدر الخام لشيت day) =====
  const s2 = workbook.Sheets["Sheet2"];
  if (!s2) throw Object.assign(new Error("الشيت 'Sheet2' غير موجود في القالب"), { status: 500 });
  const oldS2 = s2["!ref"] ? XLSX.utils.decode_range(s2["!ref"]) : null;
  logs.forEach((log, i) => {
    const r = 1 + i; // البيانات تبدأ من الصف 2 (الصف 1 رؤوس ثابتة)
    const oil = oilByEq.get(log.equipmentId);
    const isKm = log.equipment.trackingMode === "KM";
    const row: unknown[] = [
      recordNoOf(log),
      log.equipment.code,
      fmtCond(log.condition),
      log.operatingHours ?? "",
      isKm ? "" : log.endMeter ?? "",
      isKm ? log.endMeter ?? "" : "",
      "", // اسم السائق 100
      "", // اسم السائق 200
      log.diesel ?? "",
      log.productivityCount ?? (log.productivityType ?? ""),
      "",
      log.notes ?? "",
      oil?.hours ?? "",
      oil?.km ?? "",
      log.projectName || project.name,
      toExcelSerial(log.date),
      sectorNameOf(log.sectorName, log.equipment.sector),
    ];
    row.forEach((v, c) => putCell(s2, r, c, v));
  });
  if (oldS2 && oldS2.e.r > logs.length) {
    clearSheetRange(s2, 1 + logs.length, oldS2.e.r, 16, false);
  }
  s2["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(1, logs.length), c: 16 } });

  // ===== Sheet3: أوامر الشغل + الأصناف (المصدر الخام لشيت work) =====
  const s3 = workbook.Sheets["Sheet3"];
  if (!s3) throw Object.assign(new Error("الشيت 'Sheet3' غير موجود في القالب"), { status: 500 });
  const oldS3 = s3["!ref"] ? XLSX.utils.decode_range(s3["!ref"]) : null;
  if (oldS3) clearSheetRange(s3, 1, oldS3.e.r, 27, false);
  let maxOrderNo = 0;
  for (const o of orders) {
    if (o.workOrderNo != null && o.workOrderNo > maxOrderNo) maxOrderNo = o.workOrderNo;
  }
  let seq = maxOrderNo;
  let outRow = 1; // من الصف 2
  for (const o of orders) {
    const wo = o.workOrderNo != null ? o.workOrderNo : ++seq;
    const parts = o.workParts.length > 0 ? o.workParts : [null];
    let partIdx = 0;
    for (const part of parts) {
      partIdx++;
      seq = Math.max(seq, wo) + 1; // رقم فريد لكل صف (R) وأكبر من كل أرقام أوامر الشغل
      const partSerial = seq;
      const row: unknown[] = [
        wo, // A رقم أمر الشغل
        toExcelSerial(o.date), // B التاريخ
        o.orderType ?? "", // C داخلي/مامورية
        o.projectName || project.name, // D المشروع
        o.equipment.code, // E كود المعدة
        sectorNameOf(o.sectorName, o.equipment.sector), // F القطاع/المعدات
        o.meterReading ?? "", // G عداد الساعات
        o.kmMeter ?? "", // H عداد الكيلومتر
        o.workshop ?? "", // I الورشة
        o.endDate ? toExcelSerial(o.endDate) : "", // J تاريخ الخروج
        o.maintenanceType ?? "", // K نوع الصيانة
        o.description ?? "", // L الوصف
        o.action ?? "", // M الاجراء
        STATUS_AR[o.status] ?? o.status, // N الحالة
        "", // O الصيانة
        "", // P المتابعة
        o.notes ?? "", // Q السائق (ملاحظات الأمر حسب استيراد Sheet3)
        partSerial, // R رقم صف الصنف
        partIdx, // S م
        part?.name ?? "", // T الصنف
        "", // U
        "", // V
        part?.code ?? "", // W الكود
        part?.qty ?? "", // X الكمية
        "", // Y
        "", // Z
        part?.notes ?? "", // AA ملاحظات
        "", // AB
      ];
      row.forEach((v, c) => putCell(s3, outRow, c, v));
      outRow++;
    }
  }
  if (oldS3 && oldS3.e.r > outRow - 1) clearSheetRange(s3, outRow, oldS3.e.r, 27, false);
  s3["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(1, outRow - 1), c: 27 } });

  // ===== شيت day: يوم جديد جاهز للتسجيل (شكل الملف المرجعي) =====
  const day = workbook.Sheets["day"];
  if (!day) throw Object.assign(new Error("الشيت 'day' غير موجود في القالب"), { status: 500 });
  const oldDay = day["!ref"] ? XLSX.utils.decode_range(day["!ref"]) : null;
  let nextSerial = Math.max(projectBase, ...logs.map(recordNoOf)) + 1;
  const lastLogDate = logs.length ? logs[logs.length - 1].date : null;
  const now = new Date();
  const nextDaySerial = lastLogDate
    ? toExcelSerial(lastLogDate) + 1
    : toExcelSerial(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));

  // آخر قراءة/حالة لكل معدة من سجلاتها
  const lastLogByEq = new Map<number, (typeof logs)[number]>();
  for (const l of logs) lastLogByEq.set(l.equipmentId, l);

  // C3 اسم المشروع، K3 تاريخ اليوم الجديد (نفس خلايا الملف المرجعي)
  putCell(day, 2, 2, project.name);
  putCell(day, 2, 10, nextDaySerial);
  // F3/G3 (نوع الصيانة/الصنف الافتراضي للماكرو) تبقى كما في القالب

  equipments.forEach((eq, i) => {
    const r = 5 + i; // البيانات تبدأ من الصف 6
    const last = lastLogByEq.get(eq.id);
    const oil = oilByEq.get(eq.id);
    const isKm = eq.trackingMode === "KM";
    const cond = last ? fmtCond(last.condition) : "";
    const row: unknown[] = [
      nextSerial++,
      eq.code,
      cond,
      "", // ساعات التشغيل تُحسب عند الإدخال
      isKm ? "" : last?.endMeter ?? "",
      isKm ? last?.endMeter ?? "" : "",
      "", // اسم السائق نهاري
      "", // اسم السائق ليلي
      "", // السولار
      "", // الانتاجية عدد
      "", // الانتاجية نوع
      "", // ملاحظات
      oil?.hours ?? "", // M معدل تغيير الزيت\الساعة
      oil?.km ?? "", // N معدل تغيير زيت\كيلومتر
      project.name, // O المشروع
      nextDaySerial, // P التاريخ
      eq.sector?.name ?? "", // Q القطاع
    ];
    row.forEach((v, c) => putCell(day, r, c, v));
    // أعمدة المساعدة R..W تُحسب بواسطة Maintenance macro
    for (let c = 17; c <= 22; c++) putCell(day, r, c, "");
  });
  const dayLastRow = 5 + Math.max(equipments.length, 1) - 1;
  if (oldDay && oldDay.e.r > dayLastRow) {
    // الصفوف القديمة من القالب (بيانات مشروع آخر) تُفرغ مع الحفاظ على تنسيقها
    clearSheetRange(day, 5 + equipments.length, oldDay.e.r, Math.max(oldDay.e.c, 24));
  }
  const refEndRow = Math.max(oldDay?.e.r ?? dayLastRow, dayLastRow);
  const refEndCol = Math.max(oldDay?.e.c ?? 24, 24);
  day["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: refEndRow, c: refEndCol } });

  // كتابة الملف كـ xlsm buffer مع الحفاظ على VBA
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsm", bookVBA: true }) as Buffer;
  const filename = `${project.name} NEW.xlsm`;

  return { buffer, filename };
}
