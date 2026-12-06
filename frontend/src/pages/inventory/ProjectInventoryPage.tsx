import { useState, useEffect } from "react";
import { getProjectInventory, ProjectInventoryItem } from "@/services/projectInventoryService";
import { RefreshCw } from "lucide-react";
import toast from "react-hot-toast";

export default function ProjectInventoryPage() {
  const [inventory, setInventory] = useState<ProjectInventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const projectId = "p1"; // افتراضياً، سيتم جلبه من سياق المشروع الحالي

  const loadData = async () => {
    setLoading(true);
    try {
      const data = await getProjectInventory(projectId);
      setInventory(data);
    } catch (error) {
      toast.error("فشل في تحميل بيانات المخزون");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">مخزون المشروع (البيانات من نظام المديرين)</h1>
        <button onClick={loadData} className="p-2 bg-white border rounded-lg hover:bg-slate-50">
          <RefreshCw size={20} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <table className="w-full text-left">
          <thead className="bg-slate-50 border-b">
            <tr>
              <th className="px-4 py-3 text-sm font-bold text-slate-600">الصنف</th>
              <th className="px-4 py-3 text-sm font-bold text-slate-600">الوحدة</th>
              <th className="px-4 py-3 text-sm font-bold text-slate-600">الكمية المصروفة</th>
              <th className="px-4 py-3 text-sm font-bold text-slate-600">الكمية المستهلكة</th>
              <th className="px-4 py-3 text-sm font-bold text-slate-600">الرصيد المتبقي</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {inventory.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 text-sm text-slate-700 font-medium">{item.itemName}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{item.unit}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{item.initialBalance}</td>
                <td className="px-4 py-3 text-sm text-slate-600">{item.consumed}</td>
                <td className="px-4 py-3 text-sm font-bold text-indigo-600">{item.remaining}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
