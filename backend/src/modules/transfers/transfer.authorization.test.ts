/**
 * EFMS-008 + EFMS-009 — اختبارات صلاحيات (Task 05).
 *
 * EFMS-009 (الخيار A): canCancelTransfer — صاحب الطلب أو ROOT/ADMIN فقط،
 * والنطاق المشروعي شرط إضافي لغير الـ admins. الدالة نقية بلا DB.
 *
 * EFMS-008 (الخيار A): عدّادات القطاعات بنطاق الطالب — party عبر source-guard على
 * sector.service.ts (الخدمة مرتبطة بـ prisma مباشرة، ولا DB في الاختبار):
 *  - _count.equipment مقيد بـ {projectId in scope} ∪ {projectId null} عند وجود نطاق
 *  - lastDayEquipmentCounts(scope) يستقبل النطاق (وكانت تستقبله أصلاً دون استخدامٍ من list)
 *  - ROOT/ADMIN (scope=null) يبقى بلا تقييد — السلوك العام محفوظ
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canCancelTransfer } from "./transfer.service";

const sectorSrc = (() => {
  const here = (() => {
    try {
      const meta = eval("import.meta") as { url: string };
      return dirname(fileURLToPath(meta.url));
    } catch {
      return process.cwd();
    }
  })();
  const candidates = [
    join(here, "..", "sectors", "sector.service.ts"),
    join(process.cwd(), "src", "modules", "sectors", "sector.service.ts"),
  ];
  for (const c of candidates) if (existsSync(c)) return readFileSync(c, "utf8");
  throw new Error("sector.service.ts غير موجود");
})();

/* ----------------------------- EFMS-009 ----------------------------- */

test("EFMS-009: صاحب الطلب يلغي طلبه المعلق ضمن نطاقه", () => {
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 42, actorRole: "USER", scope: [8], fromProjectId: 8, toProjectId: 9 }),
    true
  );
});

test("EFMS-009: مستخدم آخر في نفس المشروع لا يلغي طلب غيره", () => {
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 43, actorRole: "USER", scope: [8], fromProjectId: 8, toProjectId: 9 }),
    false
  );
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 43, actorRole: "MANAGER", scope: [8], fromProjectId: 8, toProjectId: 9 }),
    false
  );
});

test("EFMS-009: ROOT و ADMIN يلغان أي طلب معلق", () => {
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 1, actorRole: "ROOT", scope: null, fromProjectId: 8, toProjectId: 9 }),
    true
  );
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 2, actorRole: "ADMIN", scope: null, fromProjectId: 8, toProjectId: 9 }),
    true
  );
});

test("EFMS-009: GPS ليس ROOT/ADMIN لهذا القرار — لا يلغي طلب غيره", () => {
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 7, actorRole: "GPS", scope: null, fromProjectId: 8, toProjectId: 9 }),
    false
  );
});

test("EFMS-009: حتى صاحب الطلب يُمنع خارج نطاق مشاريعه", () => {
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 42, actorRole: "USER", scope: [99], fromProjectId: 8, toProjectId: 9 }),
    false
  );
});

test("EFMS-009: النطاق عبر مشروع الوجهة أيضاً (toProjectId) كما في القاعدة السابقة", () => {
  assert.equal(
    canCancelTransfer({ submittedById: 42, actorId: 42, actorRole: "USER", scope: [9], fromProjectId: 8, toProjectId: 9 }),
    true
  );
});

/* ----------------------------- EFMS-008 ----------------------------- */

test("EFMS-008: _count.equipment مقيد بنطاق الطالب (+ معدات بلا مشروع كسياسة قائمة)", () => {
  assert.match(sectorSrc, /equipment: scope\s*\?\s*\{ where: \{ OR: \[\{ projectId: \{ in: scope \} \}, \{ projectId: null \}\] \} \}\s*:\s*true/);
});

test("EFMS-008: list يمرر النطاق إلى lastDayEquipmentCounts (كان بلا نطاق)", () => {
  assert.match(sectorSrc, /lastDayEquipmentCounts\(scope\)/);
});

test("EFMS-008: scope=null (ROOT/ADMIN/GPS) يبقي العدّ العام كما هو", () => {
  // الفرع الثلاثي: بلا نطاق → true (عدّ عام)؛ مع نطاق → where مقيد.
  const m = sectorSrc.match(/equipment: scope[\s\S]{0,200}/);
  assert.ok(m, "بنية _count.equipment غير متوقعة");
  assert.match(m![0], /:\s*true/);
});
