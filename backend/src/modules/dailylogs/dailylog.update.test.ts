/**
 * EFMS-006 + EFMS-007 — اختبارات سلوك dailylog.update (Task 04).
 *
 * EFMS-006: تحريك تاريخ/معدة السجل يخضع لنفس قاعدة تسلسل الأيام عند الإنشاء
 *   (assertNoMissingDay مع استثناء السجل نفسه)، مع بقاء تعارض نفس اليوم 409
 *   وفحص العداد كما هما.
 * EFMS-007 (القرار المعتمد — الخيار A): تجديد اللقطة يحدث فقط عند تغيير المعدة،
 *   ويُشتق من resolveEquipmentAssignmentAtDate في تاريخ السجل — لا من المشروع الحالي.
 *
 * بيئة الاختبار بلا DB حقيقية: نختبر (أ) منطق اختيار اللقطة النقي عبر
 * selectTransferAssignmentAtDate المستورد كما يفعل captureContext فعلياً،
 * و(ب) أن update يستدعي assertNoMissingDay عند التحريك ولا يستدعي captureContext
 * إلا عند تغيير المعدة — عبر فحص مصدر الخدمة (source-guard) لأن الخدمة مرتبطة
 * بـ prisma مباشرة. السلوك الكامل end-to-end (بـ DB) موثّق في وثيقة المهمة كبند staging.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { selectTransferAssignmentAtDate } from "../transfers/transfer.service";

const serviceSrc = (() => {
  // CJS build (tsc) + tsx ESM: ابحث عن الملف بجانب هذا الملف، وإن غاب (dist) ارجع للشجرة المصدرية.
  const here = (() => {
    try {
      // متعمَّد تجاوز TS1470 (المشروع CommonJS): في tsx (ESM) import.meta متاح وقت التشغيل فقط.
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

test("EFMS-006: update يستدعي assertNoMissingDay(…, id) عند تغيير التاريخ أو المعدة فقط", () => {
  const body = bodyOf("update");
  assert.match(body, /await assertNoMissingDay\(equipmentId, date, id\)/);
  const guard = body.indexOf("if (dateChanged || equipmentChanged)");
  const call = body.indexOf("await assertNoMissingDay(equipmentId, date, id)");
  assert.ok(guard >= 0 && call > guard, "نداء التسلسل لازم يكون داخل فرع التحريك");
});

test("EFMS-006: تعارض نفس اليوم يبقى 409 قبل فحص التسلسل", () => {
  const body = bodyOf("update");
  const conflict = body.indexOf("status: 409");
  const seq = body.indexOf("await assertNoMissingDay(equipmentId, date, id)");
  assert.ok(conflict >= 0 && seq > conflict, "الترتيب: 409 ثم التسلسل");
});

test("EFMS-006: assertNoMissingDay يستثني exceedId من استعلام «آخر يوم»", () => {
  const start = serviceSrc.indexOf("async function assertNoMissingDay");
  const body = serviceSrc.slice(start, start + 900);
  assert.match(body, /excludeId \?\?|excludeId != null/);
  assert.match(body, /NOT: \{ id: excludeId \}/);
});

test("EFMS-007: captureContext يُستدعى في update فقط عند equipmentChanged", () => {
  const body = bodyOf("update");
  const guard = body.indexOf("if (equipmentChanged)");
  const call = body.indexOf("await captureContext(equipmentId, date, equipment)");
  assert.ok(guard >= 0 && call > guard, "تجديد اللقطة لازم يكون مشروطاً بتغيير المعدة");
  assert.match(body, /\.\.\.snapshotPatch/);
});

test("EFMS-007: بدون تغيير معدة لا توجد snapshotPatch (اللقطة التاريخية محفوظة)", () => {
  const body = bodyOf("update");
  assert.match(body, /let snapshotPatch[^=]*= \{\}/);
  assert.match(body, /if \(equipmentChanged\) \{/);
});

test("EFMS-007: اللقطة المؤثرة في التاريخ — قبل النقل = من، بعد النقل = إلى (المنطق النقي المستخدم فعلياً)", () => {
  const transfers = [
    {
      id: 1,
      fromProjectId: 1,
      fromSectorId: 10,
      toProjectId: 2,
      toSectorId: 20,
      effectiveDate: new Date("2026-06-01T00:00:00.000Z"),
    },
  ];
  const current = { projectId: 2, sectorId: 20 };
  // سجل قبل تاريخ سريان النقل → إسناد «من» رغم أن المعدة حالياً في مشروع 2
  assert.deepEqual(
    selectTransferAssignmentAtDate(transfers, current, new Date("2026-05-15T00:00:00.000Z")),
    { projectId: 1, sectorId: 10 }
  );
  // سجل بعد السريان → إسناد «إلى»
  assert.deepEqual(
    selectTransferAssignmentAtDate(transfers, current, new Date("2026-06-15T00:00:00.000Z")),
    { projectId: 2, sectorId: 20 }
  );
  // في يوم السريان نفسه → «إلى» (effectiveDate <= recordDate)
  assert.deepEqual(
    selectTransferAssignmentAtDate(transfers, current, new Date("2026-06-01T00:00:00.000Z")),
    { projectId: 2, sectorId: 20 }
  );
});

test("EFMS-007: لا نقلات → الإسناد الحالي للمعدة (نفس سلوك captureContext عند الإنشاء)", () => {
  assert.deepEqual(
    selectTransferAssignmentAtDate([], { projectId: 7, sectorId: 70 }, new Date("2026-01-01T00:00:00.000Z")),
    { projectId: 7, sectorId: 70 }
  );
});
