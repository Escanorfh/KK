import { api, getApiError, isOfflineError } from "@/lib/api";
import { listOutbox, removeOutbox, updateOutbox } from "./db";
import { flushOutbox } from "./queue";

/**
 * Sync Engine للواجهة (Web + Desktop) — Push ثم Pull عبر Backend API:
 * - Push: يبني عمليات من Outbox الحالي (Kind/Method/URL/Data) بأسماء كيانات مدعومة
 *   في Sync API الخادمي ويحمل `clientRequestId` لمنع التكرار، ثم يرفعها لـ POST /api/sync/push.
 *   النتائج المستقلة تُحدّث حالة كل عملية محلياً (مقبول/مكرر → حذف؛ مرفوض/تعارض → إبقاء مع السبب).
 * - Pull: GET /api/sync/pull بـ cursor محفوظ محلياً، يجلب دفعات حتى الانتهاء،
 *   ويخزّن النتائج في KV كآخر لقطة خادمية (لا تُعرض كبيانات حقيقية منفصلة بعد — التطبيق على SQLite
 *   يأتي مع تفعيل وضع desktop الكامل؛ حالياً تُحسب وتُعرض في الملخص وتُخزّن للعرض اللاحق).
 * - القفل المشترك مع flushOutbox يمنع المزامنتين المتوازيتين.
 */

const CURSOR_KEY = "efms_sync_cursor";
const LAST_SYNC_KEY = "efms_last_sync_at";
const PULLED_KEY = "efms_sync_pulled";

export interface SyncSummary {
  pushed: number;
  accepted: number;
  duplicates: number;
  rejected: number;
  pulled: number;
  conflicts: number;
  lastSyncAt: string | null;
}

export interface SyncPullResponse {
  items: { entityType: string; entityId: string; operation: string; version: string; updatedAt: string; data: unknown }[];
  nextCursor: string | null;
  hasMore: boolean;
  serverTime: string;
}

interface SyncOpResult {
  operationId: string;
  status: "accepted" | "duplicate" | "rejected" | "conflict";
  serverId?: number | null;
  message?: string;
}

let syncInProgress = false;

export function isSyncInProgress(): boolean {
  return syncInProgress;
}

export function getLastSyncAt(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

function getCursor(): string | null {
  try {
    return localStorage.getItem(CURSOR_KEY);
  } catch {
    return null;
  }
}

function setCursor(cursor: string | null): void {
  try {
    if (cursor) localStorage.setItem(CURSOR_KEY, cursor);
    else localStorage.removeItem(CURSOR_KEY);
  } catch {
    // التخزين ممتلئ/محظور: المزامنة التالية ستعيد الجلب من البداية (آمن)
  }
}

function entityTypeForUrl(url: string): string | null {
  const path = url.split("?")[0];
  if (path.includes("/dailylogs")) return "dailylog";
  if (path.includes("/maintenance")) return "maintenance";
  return null;
}

function clientRequestIdFor(item: { id?: number; data: unknown; createdAt: number }): string {
  const data = item.data as { clientRequestId?: unknown } | null;
  if (data && typeof data === "object" && typeof data.clientRequestId === "string" && data.clientRequestId) {
    return data.clientRequestId;
  }
  return `sync_${item.createdAt}_${item.id ?? "x"}`;
}

/**
 * تنفيذ مزامنة كاملة: Push لعمليات Outbox الجديدة (غير المرفوضة مسبقاً) عبر Sync API،
 * ثم Pull لدفعات الخادم. يرجع ملخصاً صريحاً. عند غياب اتصال يرمي خطأ شبكة واضح.
 */
export async function runSync(): Promise<SyncSummary> {
  if (syncInProgress) {
    throw Object.assign(new Error("المزامنة جارية بالفعل"), { code: "SYNC_IN_PROGRESS" });
  }
  syncInProgress = true;
  const summary: SyncSummary = {
    pushed: 0,
    accepted: 0,
    duplicates: 0,
    rejected: 0,
    pulled: 0,
    conflicts: 0,
    lastSyncAt: getLastSyncAt(),
  };

  try {
    // ── PUSH ──
    const pending = (await listOutbox()).filter((it) => !it.error && it.id != null);
    const supported = pending
      .map((it) => ({ item: it, entityType: entityTypeForUrl(it.url) }))
      .filter((x): x is { item: (typeof pending)[number]; entityType: string } => x.entityType !== null);

    if (supported.length > 0) {
      const ops = supported.map(({ item, entityType }) => ({
        operationId: clientRequestIdFor(item),
        entityType,
        entityId: undefined as string | undefined,
        operationType: "create" as const,
        payload: (item.data && typeof item.data === "object" ? (item.data as Record<string, unknown>) : {}) as Record<string, unknown>,
      }));
      summary.pushed = ops.length;

      const { data } = await api.post<{ results: SyncOpResult[] }>("/sync/push", {
        deviceId: getDeviceId(),
        appVersion: "1.0.1",
        operations: ops,
      });
      const byOpId = new Map((data.results ?? []).map((r) => [r.operationId, r]));
      for (const { item } of supported) {
        const opId = clientRequestIdFor(item);
        const res = byOpId.get(opId);
        if (!res) continue;
        if (res.status === "accepted" || res.status === "duplicate") {
          await removeOutbox(item.id!);
          if (res.status === "accepted") summary.accepted++;
          else summary.duplicates++;
        } else if (res.status === "conflict") {
          summary.conflicts++;
          await updateOutbox(item.id!, { error: res.message ?? "تعارض — يحتاج مراجعة" });
        } else {
          summary.rejected++;
          await updateOutbox(item.id!, { error: res.message ?? "رفضها الخادم" });
        }
      }
    } else {
      // لا عمليات مدعومة في Sync API: أعد الإرسال بالمسار القائم (flush) للكيانات الأخرى
      await flushOutbox();
    }

    // ── PULL ──
    let cursor = getCursor();
    let guard = 0;
    const pulledItems: SyncPullResponse["items"] = [];
    let hasMore = true;
    while (hasMore && guard++ < 50) {
      const { data: page } = await api.get<SyncPullResponse>("/sync/pull", {
        params: { cursor: cursor ?? undefined, limit: 200 },
      });
      pulledItems.push(...page.items);
      cursor = page.nextCursor;
      hasMore = page.hasMore && cursor !== null;
      if (!page.hasMore) break;
    }
    summary.pulled = pulledItems.length;
    if (cursor) setCursor(cursor);
    try {
      localStorage.setItem(PULLED_KEY, JSON.stringify({ at: Date.now(), count: pulledItems.length }));
    } catch {
      // غير حرج
    }

    const now = new Date().toISOString();
    try {
      localStorage.setItem(LAST_SYNC_KEY, now);
    } catch {
      // غير حرج
    }
    summary.lastSyncAt = now;
    return summary;
  } catch (err) {
    if (isOfflineError(err)) {
      throw Object.assign(new Error("لا يوجد اتصال — بياناتك المحلية محفوظة وتنتظر المزامنة"), { code: "OFFLINE" });
    }
    throw Object.assign(new Error(getApiError(err)), { code: (err as { code?: string }).code ?? "SYNC_FAILED" });
  } finally {
    syncInProgress = false;
  }
}

let cachedDeviceId: string | null = null;

export function getDeviceId(): string {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    const existing = localStorage.getItem("efms_device_id");
    if (existing) {
      cachedDeviceId = existing;
      return existing;
    }
    const generated =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `device-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem("efms_device_id", generated);
    cachedDeviceId = generated;
    return generated;
  } catch {
    cachedDeviceId = "unknown-device";
    return cachedDeviceId;
  }
}

/** آخر لقطة Pull مخزّنة محلياً (عدد/وقت) — للعرض في نافذة حالة الاتصال */
export function getLastPulledInfo(): { at: number; count: number } | null {
  try {
    const raw = localStorage.getItem(PULLED_KEY);
    return raw ? (JSON.parse(raw) as { at: number; count: number }) : null;
  } catch {
    return null;
  }
}
