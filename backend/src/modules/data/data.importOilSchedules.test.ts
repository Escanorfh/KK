/**
 * Excel daily-log import: dynamic oil/filter-change schedules from «الساعة»
 * in SHEET2 (falling back to the imported sheet's hours column).
 * Source guard only (no DB): import must read SHEET2, then create/update both
 * «زيت محرك» (= الساعة) and «فلتر زيت» (= الساعة × 2).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
    join(here, "data.service.ts"),
    join(process.cwd(), "src", "modules", "data", "data.service.ts"),
  ];
  for (const c of candidates) if (existsSync(c)) return readFileSync(c, "utf8");
  throw new Error("data.service.ts غير موجود");
})();

const importBody = (() => {
  const start = serviceSrc.indexOf('} else if (entity === "dailylogs") {');
  assert.ok(start >= 0, "فرع dailylogs غير موجود");
  return serviceSrc.slice(start);
})();

test("استيراد dailylogs يقرأ عمود «الساعة» من SHEET2 ويحسب فترة الزيت ديناميكيًا", () => {
  assert.match(importBody, /extractSheet2OilHours\(named\.rows\)/);
  assert.match(importBody, /sheet2OilHours\.byCode\.get\(oilCodeKey\(code\)\)/);
  assert.match(importBody, /detectOilHoursIntervalColumn\(headers\)/);
  assert.match(importBody, /deriveOilHoursInterval\(sheet2Hours \?\? selectedOilHours\)/);
  assert.match(importBody, /oilHoursIntervalByCode\.set\(code, oilInterval\)/);
});

test("استيراد dailylogs يحدّث/ينشئ مواعيد «زيت محرك» و«فلتر زيت» (ضعف الساعة) بغض النظر عن الاسم القديم", () => {
  assert.match(importBody, /const OIL_PART_NAME = "زيت محرك"/);
  assert.match(importBody, /const FILTER_PART_NAME = "فلتر زيت"/);
  assert.match(importBody, /const filterInterval = deriveFilterHoursInterval\(raw\)/);
  assert.match(importBody, /isHourUnit\(s\.unit\) && isEngineOilPart\(s\.partName\)/);
  assert.match(importBody, /isHourUnit\(s\.unit\) && isOilFilterPart\(s\.partName\)/);
  assert.match(importBody, /prisma\.partSchedule\s*\.update\(\{ where: \{ id: row\.id \}, data: \{ interval: target\.interval \} \}\)/);
  assert.match(importBody, /where: \{ equipmentId_oilType: \{ equipmentId, oilType: OIL_TYPE \} \}/);
  assert.match(importBody, /intervalHours: interval \?\? 150/);
  assert.match(importBody, /nextDueMeter: nextDue/);
});

test("استيراد dailylogs يزامن فترة OilSchedule المحفوظة مع «الساعة»", () => {
  assert.match(importBody, /prisma\.oilSchedule\.findMany/);
  assert.match(importBody, /intervalHours: interval, nextDueMeter: row\.lastChangeMeter \+ interval/);
});

test("استيراد dailylogs يقرأ «الكيلو» من SHEET2/الشيت ويزامن مواعيد الزيت بالكيلومترات", () => {
  assert.match(importBody, /detectOilKmIntervalColumn\(headers\)/);
  assert.match(importBody, /sheet2OilHours\.kmByCode\.get\(oilCodeKey\(code\)\)/);
  assert.match(importBody, /deriveOilKmInterval\(sheet2Km \?\? selectedOilKm\)/);
  assert.match(importBody, /oilKmIntervalByCode\.set\(code, oilKmInterval\)/);
  assert.match(importBody, /const filterKmInterval = deriveFilterKmInterval\(rawKm\)/);
  assert.match(importBody, /isKmUnit\(s\.unit\) && isEngineOilPart\(s\.partName\)/);
  assert.match(importBody, /isKmUnit\(s\.unit\) && isOilFilterPart\(s\.partName\)/);
  assert.match(importBody, /unit: target\.unit/);
});

test("استيراد dailylogs يتعامل مع تصادم اسم «زيت محرك» بين وحدتي الساعة والكم", () => {
  assert.match(importBody, /const OIL_HOURS_FALLBACK_NAME = "زيت محرك \(ساعة\)"/);
  assert.match(importBody, /const OIL_KM_FALLBACK_NAME = "زيت محرك \(كم\)"/);
  assert.match(importBody, /const FILTER_HOURS_FALLBACK_NAME = "فلتر زيت \(ساعة\)"/);
  assert.match(importBody, /const FILTER_KM_FALLBACK_NAME = "فلتر زيت \(كم\)"/);
  assert.match(importBody, /const pickPartName = \(used: Set<string>, preferred: string, fallback: string\)/);
  assert.match(importBody, /partName: pickPartName\(usedNames, OIL_PART_NAME, OIL_HOURS_FALLBACK_NAME\)/);
});

test("استيراد dailylogs يقرأ أساس آخر تغيير زيت حتى بدون رؤوس (شكل RAS EL TEEN: أعمدة 19/20)", () => {
  assert.match(importBody, /detectOilLastChangeColumns\(headers\)/);
  assert.match(importBody, /const cOilLastChange = oilLastChangeCols\.hoursIndex/);
  assert.match(importBody, /oilBaselineByCode\.set\(code, oilLastCell\)/);
});

test("تصدير XLSM يكتب فترات الزيت من «زيت محرك» فقط ولا يخلطها مع «فلتر زيت»", () => {
  const exportBody = serviceSrc.slice(serviceSrc.indexOf("export async function exportProjectToXlsm"));
  assert.match(exportBody, /if \(!isEngineOilPart\(s\.partName\)\) continue;/);
  assert.match(exportBody, /cur\.km = s\.interval/);
  assert.match(exportBody, /cur\.hours = s\.interval/);
});
