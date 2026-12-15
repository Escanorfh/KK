import prisma from "../../config/prisma";
import { isDesktopMode } from "../../config/runtimeMode";
import type {
  SyncOperation,
  SyncOpResult,
  SyncPullItem,
  SyncPullResponse,
  SyncPushResponse,
  SyncStatusResponse,
} from "./sync.schemas";

/**
 * Sync Engine خادمي — Push/Pull فوق جداول EFMS القائمة، بلا Migration جديدة:
 *
 * Push:
 *  - Idempotency: `clientRequestId` الفريد على DailyLog/Maintenance (وReviewRequest)
 *    هو مفتاح منع التكرار. العملية بلا clientRequestId يُطلب منها حمله في payload.
 *  - كل عملية تُنفّذ عبر خدمة الوحدة صاحبة الكيان (لا كتابة SQL مباشرة هنا)،
 *    والنتيجة مستقلة لكل operationId.
 *  - الرفض بسبب صلاحية/تحقق لا يُعاد تلقائياً من العميل (يُعرض للمستخدم).
 *
 * Pull (Change feed بلا جدول أحداث جديد):
 *  - مسح الجداول القابلة للمزامنة مرتّباً بـ (updatedAt, id) بعد الـ cursor.
 *  - Cursor opaque = base64url({t: updatedAtISO, i: id, e: entityType}) — آخر صف مُسلَّم.
 *  - نطاق المستخدم مفروض دائماً (scope) + projectId اختياري داخله.
 *  - حذف: لا tombstones حالياً (لا جداول حذف منطقي) — الحذف الصلب لن يظهر في Pull؛
 *    موثّق كقيد حتى اعتماد آلية حذف منطقي (الخطة 9).
 */

interface SyncActor {
  id: number;
  role: string;
}

const PULL_ENTITIES = [
  "dailylog",
  "maintenance",
  "repairorder",
  "needrequest",
  "equipment",
  "oilconsumption",
  "fault",
] as const;

type PullEntity = (typeof PULL_ENTITIES)[number];

interface CursorPayload {
  t: string;
  i: number;
  e: string;
}

function encodeCursor(c: CursorPayload): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}

function decodeCursor(raw?: string): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as CursorPayload;
    if (typeof parsed.t !== "string" || typeof parsed.i !== "number" || typeof parsed.e !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function scopeFilter(scope: number[] | null | undefined, projectId?: number): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];
  if (scope) and.push({ projectId: { in: scope } });
  if (projectId != null) and.push({ projectId });
  if (!and.length) return {};
  return { AND: and };
}

/**
 * فلتر نطاق حسب الكيان: OilConsumption بلا عمود projectId مباشر في الـ schema
 * (النطاق عبر علاقة المعدة) — الفلتر العام كان يكسره بـ Unknown argument `projectId`.
 */
function entityScopeWhere(
  entity: PullEntity,
  scope: number[] | null | undefined,
  projectId?: number
): Record<string, unknown> {
  if (entity === "oilconsumption") {
    const and: Record<string, unknown>[] = [];
    if (scope) and.push({ equipment: { projectId: { in: scope } } });
    if (projectId != null) and.push({ equipment: { projectId } });
    return and.length ? { AND: and } : {};
  }
  return scopeFilter(scope, projectId);
}

/** تحويل صف Prisma لعنصر Pull (نسخة JSON آمنة بلا علاقات) */
function toPullItem(entity: PullEntity, row: Record<string, unknown>): SyncPullItem {
  const updatedAt = (row.updatedAt instanceof Date ? row.updatedAt : new Date(String(row.updatedAt ?? ""))).toISOString();
  return {
    entityType: entity,
    entityId: String(row.id ?? ""),
    operation: "upsert",
    version: updatedAt,
    updatedAt,
    data: row,
  };
}

async function pullFromEntity(
  entity: PullEntity,
  cursor: CursorPayload | null,
  limit: number,
  scope: number[] | null | undefined,
  projectId?: number
): Promise<{ items: SyncPullItem[]; last: CursorPayload | null; hasMore: boolean }> {
  const where: Record<string, unknown> = { ...entityScopeWhere(entity, scope, projectId) };
  const and: Record<string, unknown>[] = Array.isArray(where.AND) ? (where.AND as Record<string, unknown>[]) : [];
  if (cursor && cursor.e === entity) {
    and.push({
      OR: [
        { updatedAt: { gt: new Date(cursor.t) } },
        { updatedAt: new Date(cursor.t), id: { gt: cursor.i } },
      ],
    });
  }
  if (and.length) where.AND = and;

  const take = limit + 1;
  const model = (prisma as unknown as Record<string, { findMany: (args: Record<string, unknown>) => Promise<Record<string, unknown>[]> }>)[
    modelName(entity)
  ];
  const rows = await model.findMany({
    where,
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take,
  });
  const sliced = rows.slice(0, limit);
  const lastRow = sliced[sliced.length - 1];
  const last: CursorPayload | null = lastRow
    ? {
        t: (lastRow.updatedAt instanceof Date ? lastRow.updatedAt : new Date(String(lastRow.updatedAt))).toISOString(),
        i: Number(lastRow.id),
        e: entity,
      }
    : null;
  return {
    items: sliced.map((r) => toPullItem(entity, r)),
    last,
    hasMore: rows.length > limit,
  };
}

function modelName(entity: PullEntity): string {
  switch (entity) {
    case "dailylog":
      return "dailyLog";
    case "maintenance":
      return "maintenance";
    case "repairorder":
      return "repairOrder";
    case "needrequest":
      return "needRequest";
    case "equipment":
      return "equipment";
    case "oilconsumption":
      return "oilConsumption";
    case "fault":
      return "fault";
  }
}

/**
 * تنفيذ عملية Push واحدة عبر خدمة الوحدة صاحبة الكيان.
 * المبدأ: لا كتابة مباشرة هنا — كل كيان يمر بمنطق خدمته (تحقق/صلاحيات/تدقيق).
 * الكيانات المدعومة حالياً:
 *  - dailylog: منع التكرار بـ @@unique([date, equipmentId]) القائم + upsert الخدمة نفسه
 *    (لا يوجد clientRequestId على DailyLog في الـ schema — لا يُخترع عمود بلا migration).
 *  - maintenance: clientRequestId فريد على Maintenance — فحص تكرار قبلي ثم create.
 * الباقي يُرفض صراحة كـ unsupported بدل ابتلاعه.
 */
async function applyOperation(actor: SyncActor, op: SyncOperation, scope?: number[] | null): Promise<SyncOpResult> {
  const clientRequestId = (op.payload?.clientRequestId as string | undefined) ?? op.operationId;

  try {
    if (op.entityType === "dailylog") {
      if (op.operationType !== "create") {
        return { operationId: op.operationId, status: "rejected", message: "sync: update/delete لـ dailylog غير مدعوم بعد في Push" };
      }
      // منع التكرار: خدمة save نفسها upsert على (date, equipmentId) — إعادة نفس العملية تحدّث لا تكرر
      const svc = await import("../dailylogs/dailylog.service.js");
      const result = await svc.save(op.payload as never, actor.id, scope ?? null);
      const rec = (result as { record?: { id?: number }; id?: number });
      const serverId = rec.record?.id ?? rec.id ?? null;
      return {
        operationId: op.operationId,
        status: "accepted",
        serverId,
        message: (result as { updated?: boolean }).updated ? "حُدّث سجل نفس اليوم (upsert)" : undefined,
      };
    }

    if (op.entityType === "maintenance") {
      const existing = await prisma.maintenance.findFirst({ where: { clientRequestId } });
      if (existing) {
        return { operationId: op.operationId, status: "duplicate", serverId: existing.id };
      }
      if (op.operationType !== "create") {
        return { operationId: op.operationId, status: "rejected", message: "sync: update/delete لـ maintenance غير مدعوم بعد في Push" };
      }
      const svc = await import("../maintenance/maintenance.service.js");
      const created = await svc.create(
        { ...(op.payload as Record<string, unknown>), clientRequestId } as never,
        actor.id,
        scope ?? null
      );
      return { operationId: op.operationId, status: "accepted", serverId: (created as { id?: number }).id ?? null };
    }

    return {
      operationId: op.operationId,
      status: "rejected",
      message: `sync: كيان «${op.entityType}» غير مدعوم في Push بعد (مدعوم حالياً: dailylog, maintenance)`,
    };
  } catch (err) {
    const e = err as Error & { status?: number };
    if (e.status === 409) {
      return { operationId: op.operationId, status: "conflict", message: e.message };
    }
    return { operationId: op.operationId, status: "rejected", message: e.message || "sync: فشل تنفيذ العملية" };
  }
}

export async function pushOperations(
  actor: SyncActor,
  deviceId: string,
  operations: SyncOperation[],
  scope?: number[] | null
): Promise<SyncPushResponse> {
  void deviceId;
  const results: SyncOpResult[] = [];
  for (const op of operations) {
    results.push(await applyOperation(actor, op, scope));
  }
  return {
    accepted: results.filter((r) => r.status === "accepted").length,
    duplicates: results.filter((r) => r.status === "duplicate").length,
    rejected: results.filter((r) => r.status === "rejected").length,
    conflicts: results.filter((r) => r.status === "conflict").length,
    results,
  };
}

export async function pullChanges(
  cursorRaw: string | undefined,
  limit: number,
  scope: number[] | null | undefined,
  projectId?: number
): Promise<SyncPullResponse> {
  const cursor = decodeCursor(cursorRaw);
  const items: SyncPullItem[] = [];
  let last: CursorPayload | null = cursor;
  let hasMore = false;

  // مسح متسلسل بالترتيب المرجعي-أولاً: كل كيان يستهلك حتى نهاية دفعته قبل التالي
  for (const entity of PULL_ENTITIES) {
    const perEntityLimit = limit - items.length;
    if (perEntityLimit <= 0) {
      hasMore = true;
      break;
    }
    const res = await pullFromEntity(entity, cursor, perEntityLimit, scope, projectId);
    items.push(...res.items);
    if (res.last) last = res.last;
    if (res.hasMore) {
      hasMore = true;
      break;
    }
  }

  return {
    items,
    nextCursor: last ? encodeCursor(last) : null,
    hasMore,
    serverTime: new Date().toISOString(),
  };
}

export async function syncStatus(
  scope: number[] | null | undefined
): Promise<SyncStatusResponse> {
  let latest: Date | null = null;
  for (const entity of PULL_ENTITIES) {
    const model = (prisma as unknown as Record<string, { findFirst: (args: Record<string, unknown>) => Promise<Record<string, unknown> | null> }>)[
      modelName(entity)
    ];
    const row = await model.findFirst({
      where: entityScopeWhere(entity, scope),
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    });
    const at = row?.updatedAt instanceof Date ? row.updatedAt : row?.updatedAt ? new Date(String(row.updatedAt)) : null;
    if (at && (!latest || at > latest)) latest = at;
  }
  return {
    serverTime: new Date().toISOString(),
    latestUpdatedAt: latest ? latest.toISOString() : null,
    mode: isDesktopMode() ? "desktop" : "web",
  };
}
