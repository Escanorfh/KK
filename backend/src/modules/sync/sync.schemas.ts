import { z } from "zod";

/**
 * عقود Sync API (Push/Pull) — مقترح الخطة 8.4 منفّذاً بحذر:
 * - Push: عمليات Outbox من Desktop/Web، كل عملية بنتيجة مستقلة (لا نجاح كلي/فشل كلي).
 * - Pull: Cursor شفاف opaque (base64url JSON) — العميل لا يفسره.
 * لا يدخل أي SQL من العميل للخادم؛ التحقق والصلاحيات خادمية دائماً.
 */

export const syncOperationSchema = z.object({
  operationId: z.string().min(1).max(200),
  entityType: z.string().min(1).max(80),
  entityId: z.string().max(200).optional(),
  operationType: z.enum(["create", "update", "delete"]),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
});

export const syncPushSchema = z.object({
  deviceId: z.string().min(1).max(200),
  appVersion: z.string().max(60).optional(),
  operations: z.array(syncOperationSchema).min(1).max(200),
});

export type SyncPushBody = z.infer<typeof syncPushSchema>;
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const syncPullQuerySchema = z.object({
  cursor: z.string().max(2000).optional(),
  /** حد أقصى للدفعة (افتراضي 200، أقصى 1000) */
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  /** نطاق المشروع (اختياري — الخادم يفرض scope المستخدم فوقه) */
  projectId: z.coerce.number().int().positive().optional(),
});

export type SyncPullQuery = z.infer<typeof syncPullQuerySchema>;

export interface SyncOpResult {
  operationId: string;
  status: "accepted" | "duplicate" | "rejected" | "conflict";
  serverId?: number | null;
  message?: string;
}

export interface SyncPushResponse {
  accepted: number;
  duplicates: number;
  rejected: number;
  conflicts: number;
  results: SyncOpResult[];
}

export interface SyncPullItem {
  entityType: string;
  entityId: string;
  operation: "upsert" | "delete";
  version: string;
  updatedAt: string;
  data: Record<string, unknown> | null;
}

export interface SyncPullResponse {
  items: SyncPullItem[];
  nextCursor: string | null;
  hasMore: boolean;
  serverTime: string;
}

export interface SyncStatusResponse {
  serverTime: string;
  /** أحدث updatedAt في الجداول القابلة للمزامنة ضمن نطاق المستخدم */
  latestUpdatedAt: string | null;
  mode: "web" | "desktop";
}
