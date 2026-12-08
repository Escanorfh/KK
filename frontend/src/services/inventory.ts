import api from "@/lib/api";

export interface InventoryItem {
  id: number;
  itemCode: string;
  itemName: string;
  unit?: string | null;
  centerCode?: string | null;
  centerName?: string | null;
  quantity?: number | null;
  balance?: number | null;
}

/**
 * جلب الأصناف من خدمة المخزون للـ Autocomplete
 * يدعم التصفية النصية عبر query parameter
 */
export const getInventoryItems = async (
  search?: string,
  projectId?: string,
  centerCode?: string
): Promise<InventoryItem[]> => {
  const params: Record<string, string> = {};
  if (search) params.search = search;
  if (projectId) params.projectId = projectId;
  if (centerCode) params.centerCode = centerCode;

  const { data } = await api.get<InventoryItem[]>("/inventory/items", {
    params,
  });
  return data ?? [];
};

/**
 * جلب أرصدة المخزون لكل الأصناف (لعرض الرصيد الحالي)
 */
export const getInventoryBalances = async (
  centerCode?: string
): Promise<InventoryItem[]> => {
  const params: Record<string, string> = {};
  if (centerCode) params.centerCode = centerCode;

  const { data } = await api.get<InventoryItem[]>("/inventory/balances", {
    params,
  });
  return data ?? [];
};
