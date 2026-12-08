/**
 * DailyLog CSV export row builder.
 *
 * Exported project/sector MUST be the stored snapshot of the record itself.
 * The equipment relation is used only for code/name, never for project/sector,
 * so a re-import or equipment transfer can never change an exported history.
 */

export const DAILYLOG_CSV_HEADERS = [
  "م",
  "كود المعدة",
  "الصلاحية",
  "ساعات التشغيل",
  "عداد الساعات",
  "عداد الكياومترات",
  "اسم السائق",
  "",
  "السولار",
  "الانتاجية",
  "",
  "ملاحظات",
  "الساعة",
  "الكيلو",
  "المشروع",
  "التاريخ",
  "القطاع",
];

const CONDITION_AR: Record<string, string> = {
  GOOD: "صالح",
  BROKEN: "عاطل",
  STOPPED: "متوقف",
};

export interface DailyLogExportRecord {
  id: number;
  date: Date;
  equipment: { code: string; name: string };
  projectName?: string | null;
  projectCode?: string | null;
  sectorName?: string | null;
  endMeter?: number | null;
  operatingHours?: number | null;
  diesel?: number | null;
  productivityType?: string | null;
  productivityCount?: number | null;
  condition?: string | null;
  conditionNote?: string | null;
  notes?: string | null;
  user?: { name: string } | null;
}

export const UNKNOWN_CONTEXT_LABEL = "غير محدد";

/** صيغة التاريخ M/D/YYYY مثل 8/23/2026 (حسب ملف ABO QEER.xlsm sheet2). */
export function fmtDateMdY(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return "";
  const m = date.getMonth() + 1;
  const day = date.getDate();
  const y = date.getFullYear();
  return `${m}/${day}/${y}`;
}

/**
 * «رقم السجل» في التصدير = id + (رقم كود المشروع × 1,000,000).
 *
 * Project.code حقل نصي حر، فنستخدم أرقامه فقط ("P-105" → 105، "105" → 105).
 * بلا كود أو بلا أرقام ⇒ يبقى الرقم = id كما هو.
 * المعرّف id فريد عالميًا، فالإضافة لا تُنشئ تعارضات بين السجلات.
 */
export const PROJECT_CODE_FACTOR = 1_000_000;

export function dailyLogRecordNo(
  record: Pick<DailyLogExportRecord, "id" | "projectCode">
): number {
  const digits = (record.projectCode ?? "").replace(/\D/g, "");
  if (!digits) return record.id;
  return record.id + Number.parseInt(digits, 10) * PROJECT_CODE_FACTOR;
}

/** Same values the Data Day table shows, in the same order. */
export function buildDailyLogExportRow(r: DailyLogExportRecord): unknown[] {
  const conditionAr = r.condition ? CONDITION_AR[r.condition] ?? r.condition : "";
  return [
    dailyLogRecordNo(r),                                          // 0 م (رقم السجل)
    r.equipment.code,                                              // 1 كود المعدة
    conditionAr,                                                   // 2 الصلاحية
    r.operatingHours ?? "",                                        // 3 ساعات التشغيل
    r.endMeter ?? "",                                              // 4 عداد الساعات
    "",                                                            // 5 عداد الكياومترات (غير متاح في السجل اليومي)
    "",                                                            // 6 اسم السائق (غير متاح في السجل اليومي)
    "",                                                            // 7 (عمود فارغ)
    r.diesel ?? "",                                                // 8 السولار
    r.productivityCount ?? r.productivityType ?? "",               // 9 الانتاجية
    "",                                                            // 10 (عمود فارغ)
    r.notes ?? "",                                                 // 11 ملاحظات
    "",                                                            // 12 الساعة (غير متاح في السجل اليومي)
    "",                                                            // 13 الكيلو (غير متاح في السجل اليومي)
    r.projectName || r.projectCode || UNKNOWN_CONTEXT_LABEL,        // 14 المشروع
    fmtDateMdY(r.date),                                            // 15 التاريخ (M/D/YYYY)
    r.sectorName || UNKNOWN_CONTEXT_LABEL,                         // 16 القطاع
  ];
}
