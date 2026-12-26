/**
 * Excel daily-log import: dynamic oil/filter-change schedules from «الساعة».
 * Source guard only (no DB): import must use the pure interval helpers and
 * create/update both «زيت محرك» (= الساعة) and «فلتر محرك» (= الساعة × 2).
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

test("استيراد dailylogs يكتشف عمود الساعة ويحسب فترة الزيت ديناميكيًا", () => {
  assert.match(importBody, /detectOilHoursIntervalColumn\(headers\)/);
  assert.match(importBody, /deriveOilHoursInterval\(oilHoursCell\)/);
  assert.match(importBody, /oilHoursIntervalByCode\.set\(code, oilInterval\)/);
});

test("استيراد dailylogs ينشئ/يحدّث «زيت محرك» و«فلتر محرك» (ضعف الساعة)", () => {
  assert.match(importBody, /const OIL_PART_NAME = "زيت محرك"/);
  assert.match(importBody, /const FILTER_PART_NAME = "فلتر محرك"/);
  assert.match(importBody, /const filterInterval = deriveFilterHoursInterval\(raw\)/);
  assert.match(importBody, /where: \{ equipmentId_oilType: \{ equipmentId, oilType: OIL_TYPE \} \}/);
  assert.match(importBody, /intervalHours: interval \?\? 150/);
  assert.match(importBody, /nextDueMeter: nextDue/);
});
