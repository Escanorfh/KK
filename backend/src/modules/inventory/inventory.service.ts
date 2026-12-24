import {
  managersStorageInventory,
  ManagersApiError,
  type ManagersStorageBalanceItem,
  type ManagersStorageInventory,
} from "../../utils/managers";

/**
 * عقد استجابة EFMS الداخلي للمخزون — ثابت حتى لو اختلف شكل ردّ MMS الداخلي.
 * ملاحظة أمانة بيانات: `consumed`/`remaining` تُرجَع كما أرسلها MMS فقط؛
 * إن لم يرسلهما تُترك null (لا صفر مخمّن) ولا تُحسب محلياً في هذه المرحلة.
 */
export interface ProjectInventoryItemDto {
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

export interface ProjectInventoryResponse {
  projectId: number;
  source: "MMS";
  fetchedAt: string;
  items: ProjectInventoryItemDto[];
  storages: { storageId: string; storageName: string | null; itemCount: number }[];
  warnings: { code: string; message: string }[];
}

function toDtoItem(item: ManagersStorageBalanceItem): ProjectInventoryItemDto {
  return {
    id: `${item.storageId}::${item.itemId}`,
    itemId: item.itemId,
    itemName: item.itemName,
    unit: item.unit,
    initialBalance: item.balance,
    consumed: item.consumed,
    remaining: item.remaining,
    storageId: item.storageId,
    storageName: item.storageName,
  };
}

/**
 * جلب مخزون المشروع من MMS عبر الخادم (قراءة فقط).
 * ملاحظة ربط موثّقة: عقد MMS الحالي لا يعرّف علاقة مخزن↔مشروع EFMS؛
 * لذا تُرجَع كل مخازن التوكن كما هي مع وسم المشروع المطلوب، وتُسجَّل ملاحظة صريحة
 * في warnings عند غياب ربط مؤكد — بدل ادعاء فلترة مشروع لم تثبت.
 * (لا تُنفَّذ فلترة على projectId=fake هنا؛ عند تأكيد العلاقة تُضاف في هذا الموضع)
 */
export async function getProjectInventory(
  projectId: number
): Promise<ProjectInventoryResponse> {
  let result: {
    storages: ManagersStorageInventory[];
    warnings: { code: string; message: string }[];
    fetchedAt: string;
  };
  try {
    result = await managersStorageInventory();
  } catch (err) {
    if (err instanceof ManagersApiError) throw err;
    throw err;
  }

  const items: ProjectInventoryItemDto[] = [];
  const storages = result.storages.map((s) => {
    const mapped = s.items.map(toDtoItem);
    items.push(...mapped);
    return { storageId: s.storageId, storageName: s.storageName, itemCount: mapped.length };
  });

  const warnings = [...result.warnings];
  warnings.push({
    code: "INVENTORY_SCOPE_NOTE",
    message:
      "مخازن نظام المدرين تُعرض كما هي للتوكن الحالي؛ ربط المخزن بالمشروع غير مؤكد بعد في عقد MMS، فراجع اسم المخزن قبل الاعتماد.",
  });

  return {
    projectId,
    source: "MMS",
    fetchedAt: result.fetchedAt,
    items,
    storages,
    warnings,
  };
}
