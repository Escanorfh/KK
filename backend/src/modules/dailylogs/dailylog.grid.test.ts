/**
 * اختبارات شبكة الإدخال (GET /dailylogs/grid).
 *
 * البيئة بلا قاعدة بيانات: نختبر (أ) دالة اختيار أساس العداد النقية،
 * و(ب) أن استعلام الشبكة يمر على utils/scope، وفلتر المشروع/القطاع يُطبق على
 * لقطة السجل (DailyLog.projectId/sectorId)، وأن صفوف الشبكة مصدرها آخر يوم
 * مسجّل قبل التاريخ المختار (+ سجلات اليوم نفسه) في عدد ثابت من الاستعلامات.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pickMeterBaseline } from "./dailylog.service";

const serviceSrc = (() => {
  const here = (() => {
    try {
      const meta = eval("import.meta") as { url: string };
      return dirname(fileURLToPath(meta.url));
    } catch {
      return process.cwd();
    }
  })();
  const candidates = [
    join(here, "dailylog.service.ts"),
    join(here, "..", "..", "..", "src", "modules", "dailylogs", "dailylog.service.ts"),
    join(process.cwd(), "src", "modules", "dailylogs", "dailylog.service.ts"),
  ];
  for (const c of candidates) if (existsSync(c)) return readFileSync(c, "utf8");
  throw new Error("dailylog.service.ts غير موجود بجوار الاختبار");
})();

function bodyOf(fnName: string): string {
  const start = serviceSrc.indexOf(`export async function ${fnName}`);
  assert.ok(start >= 0, `${fnName} غير موجود`);
  const next = serviceSrc.indexOf("\nexport async function ", start + 1);
  return serviceSrc.slice(start, next > 0 ? next : undefined);
}

test("dayGrid: يقيّد المعدات بنفس نطاق المشاريع (scopeOr)", () => {
  const body = bodyOf("dayGrid");
  assert.match(body, /const own = scopeOr\(scope\)/);
  assert.match(body, /if \(own\) eqAnd\.push\(\{ OR: own \}\)/);
});

test("dayGrid: فلتر المشروع والقطاع على إسناد المعدة الحالي — النقل يخفيها من المشروع القديم", () => {
  const body = bodyOf("dayGrid");
  assert.match(body, /if \(projectId\) eqAnd\.push\(\{ projectId \}\)/);
  assert.match(body, /if \(sectorId\) eqAnd\.push\(\{ sectorId \}\)/);
  assert.match(body, /const baseWhere: Prisma\.DailyLogWhereInput = eqAnd\.length \? \{ equipment: equipmentWhere \} : \{\}/);
  assert.match(body, /projectId: \{ not: null \}/);
});

test("dayGrid: صفوف الشبكة مصدرها آخر سجل سابق لكل معدة + سجلات اليوم (ترحيل بدون تغيير)", () => {
  const body = bodyOf("dayGrid");
  assert.match(body, /prisma\.dailyLog\.findFirst\(/);
  assert.match(body, /orderBy: \[\{ date: "desc" \}, \{ id: "desc" \}\]/);
  assert.match(body, /distinct: \["equipmentId"\]/);
  assert.match(body, /for \(const log of prevLogs\) rowIds\.add\(log\.equipmentId\)/);
  assert.match(body, /for \(const log of todayLogs\) rowIds\.add\(log\.equipmentId\)/);
  assert.match(body, /lastLogDate: lastLogDate \? isoDay\(lastLogDate\) : null/);
});

test("dayGrid: عدد ثابت من الاستعلامات (بدون استعلام لكل معدة)", () => {
  const body = bodyOf("dayGrid");
  assert.match(body, /prisma\.dailyLog\.findMany/);
  assert.match(body, /new Map/);
});

test("dayGrid: تصفير العداد يدخل في حساب أساس العداد", () => {
  const body = bodyOf("dayGrid");
  assert.match(body, /prisma\.meterReset\.findMany/);
  assert.match(body, /pickMeterBaseline\(/);
});

test("pickMeterBaseline: أحدث قراءة تفوز (سجل أو تصفير)", () => {
  const older = { date: new Date("2026-12-10T00:00:00.000Z"), meter: 100 };
  const newer = { date: new Date("2026-12-12T00:00:00.000Z"), meter: 50 };
  assert.equal(pickMeterBaseline(older, newer)?.source, "RESET");
  assert.equal(pickMeterBaseline(older, newer)?.meter, 50);
  assert.equal(pickMeterBaseline(newer, older)?.source, "LOG");
  assert.equal(pickMeterBaseline(newer, older)?.meter, 50);
});

test("pickMeterBaseline: يتجاهل القيم الفارغة ويرجع null عند عدم وجود قراءة", () => {
  const empty = { date: new Date("2026-12-10T00:00:00.000Z"), meter: null };
  assert.equal(pickMeterBaseline(empty, null), null);
  assert.equal(pickMeterBaseline(null, null), null);
  assert.deepEqual(
    pickMeterBaseline(empty, { date: new Date("2026-12-11T00:00:00.000Z"), meter: 10 }),
    { date: new Date("2026-12-11T00:00:00.000Z"), meter: 10, source: "RESET" },
  );
});

test("carryForwardMissingDays: موجودة وتُنشئ سجلات الأيام الناقصة بنفس الصلاحية والعداد", () => {
  const start = serviceSrc.indexOf("export async function carryForwardMissingDays");
  assert.ok(start >= 0, "carryForwardMissingDays غير موجودة");
  const body = serviceSrc.slice(start, start + 1800);
  assert.match(body, /skipDuplicates: true/);
  assert.match(body, /endMeter: last\.endMeter/);
  assert.match(body, /condition: last\.condition/);
  assert.match(serviceSrc, /await carryForwardMissingDays\(input\.equipmentId, date, userId\);\s*\n\s*await assertNoMissingDay\(input\.equipmentId, date\)/);
});
