import { useState, useEffect } from "react";
import { getProjectInventory, ProjectInventoryItem } from "@/services/projectInventoryService";
import { RefreshCw } from "lucide-react";
import toast from "react-hot-toast";

// استدعاء سياق المشروع الفعلي إن وجد، وإلا نستخدم "all" لجلب جميع الأصناف
function getActiveProjectId(): string | null {
  if (typeof window === "undefined") return null;
  const ctx = (window as any).__EFMS_ACTIVE_PROJECT_ID__;
  return ctx ? String(ctx) : null;
}

export default function ProjectInventoryPage() {
  const [inventory, setInventory] = useState<ProjectInventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const projectId = getActiveProjectId() || "all";

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getProjectInventory(projectId);
      setInventory(data);
      if (!data || data.length === 0) {
        setError("لا توجد بيانات مخزون لهذا المشروع في نظام المديرين");
      }
    } catch (error) {
      setError("فشل في تحميل بيانات المخزون من نظام المديرين");
      toast.error("فشل في تحميل بيانات المخزون");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [projectId]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">مخزون المشروع (البيانات من نظام المديرين)</h1>
        <button onClick={loadData} className="p-2 bg-white border rounded-lg hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed">
          <RefreshCw size={20} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {error && !loading && inventory.length === 0 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-8 flex justify-center items-center space-x-2">
          <RefreshCw size={24} className="animate-spin" />
          <span className="text-sm text-slate-600">جاري تحميل المخزون...</span>
        </div>
      ) : (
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
      )}
    </div>
  );
}
