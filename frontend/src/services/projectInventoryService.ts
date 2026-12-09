import api from "@/lib/api";

export interface ProjectInventoryItem {
  id: string;
  projectId: string;
  itemName: string;
  unit: string;
  initialBalance: number; // الكمية المصروفة من المركز الرئيسي (رصيد المخزن)
  consumed: number;       // الكمية المستهلكة في أعمال الصيانة (يُحسب محلياً من EFMS)
  remaining: number;      // الرصيد المتبقي = initialBalance - consumed
}

interface StorageBalance {
  itemId: string;
  itemName: string;
  unit: string;
  balance: number;
  storageId: string;
  storageName: string;
}

/**
 * إعدادات نظام المدرين (Managers System) — EFMS يستهلك APIs المخازن من هناك.
 * في Production تُضبط عبر Vercel Environment Variables:
 *   MANAGERS_API_URL = عنوان نظام المدرين (مثلاً https://managers.kk.example.com/api)
 *   MANAGERS_API_TOKEN = التوكن المولّد من نظام المدرين
 * في Development يُستخدم mock数据 حتى يُفتح نظام المدرين.
 */
const MANAGERS_API_URL = import.meta.env.VITE_MANAGERS_API_URL || "";
const MANAGERS_API_TOKEN =
  import.meta.env.VITE_MANAGERS_API_TOKEN ||
  "kktok_701b197b9932848b6d7206a9d974ed3a5a9eed8c80963d56";

const managersHeaders = {
  Authorization: `Bearer ${MANAGERS_API_TOKEN}`,
  "Content-Type": "application/json",
};

/**
 * بيانات تجريبية (Mock Data) حتى تفعيل نظام المدرين على Production.
 */
export const mockInventory: ProjectInventoryItem[] = [
  { id: "1", projectId: "1", itemName: "زيت محرك 15W40", unit: "لتر", initialBalance: 1000, consumed: 150, remaining: 850 },
  { id: "2", projectId: "1", itemName: "شرفنطح", unit: "لتر", initialBalance: 1000, consumed: 0, remaining: 1000 },
  { id: "3", projectId: "1", itemName: "شرفنطح2", unit: "لتر", initialBalance: 500, consumed: 0, remaining: 500 },
  { id: "4", projectId: "2", itemName: "زيت محرك 15W40", unit: "لتر", initialBalance: 2000, consumed: 300, remaining: 1700 },
];

/**
 * جلب مخزونات مشروع معين من نظام المدرين.
 * يُستدعى APIs: GET /api/storages ثم GET /api/storages/{id}/balance لكل مخزن.
 * لو تعطل الاتصال أو لم يُضبط MANAGERS_API_URL، يرجع mock كبديل.
 */
export const getProjectInventory = async (
  projectId: string | null
): Promise<ProjectInventoryItem[]> => {
  // إذا لم يُضبط عنوان نظام المدرين → ارجع mock (Development)
  if (!MANAGERS_API_URL) {
    return new Promise((resolve) => {
      setTimeout(() => {
        if (!projectId || projectId === "null") {
          resolve(mockInventory); // إرجاع جميع الأصناف إذا لم يتم تحديد مشروع
        } else {
          const filtered = mockInventory.filter(
            (item) => String(item.projectId) === String(projectId)
          );
          resolve(filtered);
        }
      }, 100);
    });
  }

  try {
    const base = MANAGERS_API_URL.replace(/\/$/, "");

    // 1. جلب قائمة المخازن
    const storagesRes = await fetch(`${base}/storages`, {
      headers: managersHeaders,
    });
    if (!storagesRes.ok) throw new Error(`فشل جلب المخازن: ${storagesRes.status}`);
    const storages = await storagesRes.json();

    // 2. لكل مخزن، جلب رصيد الأصناف
    const items: ProjectInventoryItem[] = [];
    for (const storage of storages) {
      const storageId = storage.id || storage.storageId;
      if (!storageId) continue;

      const balanceRes = await fetch(`${base}/storages/${storageId}/balance`, {
        headers: managersHeaders,
      });
      if (!balanceRes.ok) continue;
      const balances: StorageBalance[] = await balanceRes.json();

      for (const b of balances) {
        const initial = Number(b.balance ?? 0);
        items.push({
          id: `${storageId}-${b.itemId}`,
          projectId: String(projectId || ""),
          itemName: b.itemName || "صنف غير محدد",
          unit: b.unit || "",
          initialBalance: initial,
          consumed: 0, // يُحسب محلياً من أعمال الصيانة في EFMS لاحقًا
          remaining: initial,
        });
      }
    }

    return items;
  } catch (err) {
    console.error("[projectInventoryService] خطأ في جلب مخازن نظام المدرين:", err);
    // fallback إلى mock عند فشل الاتصال
    return new Promise((resolve) => {
      setTimeout(() => {
        if (!projectId || projectId === "null") {
          resolve(mockInventory);
        } else {
          const filtered = mockInventory.filter(
            (item) => String(item.projectId) === String(projectId)
          );
          resolve(filtered);
        }
      }, 100);
    });
  }
};

/**
 * البحث عن صنف معين في المخازن وإرجاع رصيده.
 * يُستدعى API: GET /api/storages/search-item?itemId=...&storageId=...
 */
export const searchItemBalance = async (
  itemId: string,
  storageId?: string
): Promise<StorageBalance | null> => {
  if (!MANAGERS_API_URL) return null;

  try {
    const base = MANAGERS_API_URL.replace(/\/$/, "");
    const url = new URL(`${base}/storages/search-item`);
    url.searchParams.set("itemId", itemId);
    if (storageId) url.searchParams.set("storageId", storageId);

    const res = await fetch(url.toString(), { headers: managersHeaders });
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    console.error("[projectInventoryService] خطأ في البحث عن رصيد الصنف:", err);
    return null;
  }
};

// ── طلبات صرف المواقع (Site Dispense Requests) من نظام المديرين عبر EFMS Backend ──
// التوكن يبقى على السيرفر (MANAGERS_API_TOKEN) — الواجهة تنادي EFMS فقط.

export interface DispenseRequestItem {
  id: number;
  request_id: number;
  item_order: number | null;
  item_name: string;
  item_code: string | null;
  unit: string | null;
  quantity: number | null;
  equipment_code_name: string | null;
  current_balance: number | null;
  local_supply: boolean | null;
  external_supply: boolean | null;
  notes: string | null;
}

export interface DispenseRequest {
  id: number;
  order_number: number | null;
  requisition_number: string | null;
  sector: string | null;
  project_id: number | null;
  project_name: string | null;
  requesting_entity: string | null;
  request_date: string | null;
  status: string | null;
  notes: string | null;
  items_count: number | null;
  total_quantity: number | null;
  items_preview: string | null;
  created_by_name: string | null;
  created_at: string | null;
  items?: DispenseRequestItem[] | null;
}

export interface FlatDispenseItem extends DispenseRequestItem {
  order_number: number | null;
  request_date: string | null;
  project_name: string | null;
  sector: string | null;
  requesting_entity: string | null;
  status: string | null;
}

export interface ManagersProjectOption {
  id: number;
  title: string;
  code: string | null;
}

export async function listManagersProjects(): Promise<ManagersProjectOption[]> {
  const { data } = await api.get<ManagersProjectOption[]>("/managers/projects");
  return data ?? [];
}

export async function listDispenseRequests(
  projectId: number
): Promise<{ total: number; requests: DispenseRequest[] }> {
  const { data } = await api.get("/site-dispense-requests", {
    params: { project_id: projectId },
  });
  return { total: data?.total ?? 0, requests: data?.site_dispense_requests ?? [] };
}

export async function listDispenseItems(
  projectId: number
): Promise<{ total: number; items: FlatDispenseItem[] }> {
  // جلب الطلبات مع بنودها (include_items=1 هو الافتراضي)
  const { data } = await api.get("/site-dispense-requests", {
    params: {
      project_id: projectId,
      include_items: 1,
    },
  });

  console.log("DEBUG: Raw API /site-dispense-requests data:", data);

  const requests = data?.site_dispense_requests ?? [];

  // استخراج الأصناف من بنود الطلبات وتسطيحها في مصفوفة واحدة
  const allItems: FlatDispenseItem[] = [];
  requests.forEach((req: DispenseRequest) => {
    const items = req.items ?? [];
    items.forEach((item: DispenseRequestItem) => {
      allItems.push({
        ...item,
        order_number: req.order_number ?? null,
        request_date: req.request_date ?? null,
        project_name: req.project_name ?? null,
        sector: req.sector ?? null,
        requesting_entity: req.requesting_entity ?? null,
        status: req.status ?? null,
      } as FlatDispenseItem);
    });
  });

  return { total: allItems.length, items: allItems };
}

export async function getDispenseRequest(id: number): Promise<DispenseRequest> {
  const { data } = await api.get(`/site-dispense-requests/${id}`);
  return data?.site_dispense_request ?? data;
}
