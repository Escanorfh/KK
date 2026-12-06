export interface ProjectInventoryItem {
  id: string;
  projectId: string;
  itemName: string;
  unit: string;
  initialBalance: number; // الكمية المصروفة من المركز الرئيسي
  consumed: number;       // الكمية المستهلكة في أعمال الصيانة
  remaining: number;      // الرصيد المتبقي
}

// بيانات تجريبية (Mock Data) حتى تفعيل نظام المديرين
export const mockInventory: ProjectInventoryItem[] = [
  { id: "1", projectId: "1", itemName: "زيت محرك 15W40", unit: "لتر", initialBalance: 1000, consumed: 150, remaining: 850 },
  { id: "2", projectId: "1", itemName: "شرفنطح", unit: "لتر", initialBalance: 1000, consumed: 0, remaining: 1000 },
  { id: "3", projectId: "1", itemName: "شرفنطح2", unit: "لتر", initialBalance: 500, consumed: 0, remaining: 500 },
  { id: "4", projectId: "2", itemName: "زيت محرك 15W40", unit: "لتر", initialBalance: 2000, consumed: 300, remaining: 1700 },
];

export const getProjectInventory = async (projectId: string): Promise<ProjectInventoryItem[]> => {
  // في المستقبل، سيتم استدعاء API لنظام المديرين هنا.
  // حالياً، إذا لم يتم تمرير projectId، نعيد جميع الأصناف المتاحة (لأي مشروع)
  // وذلك لأن نموذج WORK لا يحدد المشروع يدوياً، بل يتم ملؤه تلقائياً من المعدة المختارة.
  return new Promise((resolve) => {
    setTimeout(() => {
      if (!projectId || projectId === "null") {
        resolve(mockInventory); // إرجاع جميع الأصناف إذا لم يتم تحديد مشروع
      } else {
        const filtered = mockInventory.filter(item => String(item.projectId) === String(projectId));
        resolve(filtered);
      }
    }, 100);
  });
};
