import { z } from "zod";

/**
 * projectId إلزامي لعزل المخزون بالمشروع المسموح.
 * لا يُقبل "all" إطلاقاً — لا يوجد مفهوم «مخزون كل المشاريع» في صفحة المشروع الواحد،
 * وقبوله سيعرض مخازن مشاريع أخرى لمستخدم محدود الصلاحية.
 */
export const inventoryQuerySchema = z.object({
  projectId: z.coerce.number().int().positive(),
});

export type InventoryQuery = z.infer<typeof inventoryQuerySchema>;
