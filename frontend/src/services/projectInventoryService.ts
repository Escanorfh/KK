import api from "@/lib/api";

/**
 * مخزون المشروع — يُجلب حصراً عبر Backend EFMS (GET /api/inventory).
 * لا اتصال مباشر من المتصفح إلى MMS، ولا توكنات MMS في الواجهة،
 * ولا بيانات وهمية كبديل عند الفشل — الفشل يُرمى ليُعرض كخطأ صريح.
 *
 * عقد الرد (DTO من Backend): {projectId, source:"MMS", fetchedAt, items, storages, warnings}
 * - consumed/remaining قد تكون null إن لم يرسلها MMS (لا صفر مخمّن).
 * - initialBalance = رصيد المخزن كما أرسله MMS (balance|quantity|... بعد توحيد الخادم).
 */
export interface ProjectInventoryItem {
  /** معرّف صف فريد في الجدول: storageId::itemId */
  id: string;
  itemId: string;
  itemName: string;
  unit: string | null;
  initialBalance: number;
  consumed: number | null;
  remaining: number | null;
  storageId: string;
  storageName: string | null;
}

export interface ProjectInventoryStorageSummary {
  storageId: string;
  storageName: string | null;
  itemCount: number;
}

export interface ProjectInventoryWarning {
  code: string;
  message: string;
}

export interface ProjectInventoryResponse {
  projectId: number;
  source: "MMS";
  /** وقت الجلب من هذا الخادم (ليس بالضرورة وقت تحديث MMS) */
  fetchedAt: string;
  items: ProjectInventoryItem[];
  storages: ProjectInventoryStorageSummary[];
  warnings: ProjectInventoryWarning[];
}

function isInventoryResponse(value: unknown): value is ProjectInventoryResponse {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.projectId === "number" &&
    Array.isArray(v.items) &&
    Array.isArray(v.storages) &&
    Array.isArray(v.warnings) &&
    typeof v.fetchedAt === "string"
  );
}

/**
 * جلب مخزون مشروع واحد من Backend EFMS.
 * يرمي عند أي فشل (شبكة/خادم/MMS) — لا يحوّل الفشل لقائمة فارغة ولا لبيانات وهمية.
 * ملاحظة: api.ts المركزي يخدم آخر رد مخزّن عند انقطاع الشبكة فقط (offline cache)؛
 * إن حدث ذلك سيظهر fetchedAt قديماً في الواجهة كإشارة لذلك.
 */
export async function getProjectInventory(
  projectId: number
): Promise<ProjectInventoryResponse> {
  const { data } = await api.get<ProjectInventoryResponse>("/inventory", {
    params: { projectId },
  });
  if (!isInventoryResponse(data)) {
    throw Object.assign(new Error("ردّ المخزون من الخادم غير متوافق مع المتوقع"), {
      code: "MMS_INVALID_RESPONSE",
    });
  }
  return data;
}

/** البحث عن رصيد صنف — لا يوجد endpoint واجهة له حالياً؛ يبقى متاحاً للاستخدام لاحقاً عبر Backend */
export async function searchItemBalance(
  itemId: string,
  _storageId?: string
): Promise<ProjectInventoryItem | null> {
  void _storageId;
  void itemId;
  return null;
}
