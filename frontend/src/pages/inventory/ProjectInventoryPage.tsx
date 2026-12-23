import { useState, useEffect, useCallback } from "react";
import {
  getProjectInventory,
  type ProjectInventoryResponse,
} from "@/services/projectInventoryService";
import { useAuth } from "@/context/AuthContext";
import { getApiError } from "@/lib/api";
import { RefreshCw, AlertTriangle, WifiOff } from "lucide-react";
import toast from "react-hot-toast";

/**
 * مخزون المشروع — البيانات من نظام المديرين (MMS) عبر Backend EFMS فقط.
 * المشروع يُختار من فلتر الصفحة (لا صفحة اختيار مشروع منفصلة)؛ بدون مشروع لا يُرسل أي طلب.
 * أخطاء MMS تظهر صراحةً مع زر إعادة محاولة — لا بيانات وهمية ولا قائمة فارغة صامتة.
 */
export default function ProjectInventoryPage() {
  const { activeProjectId, availableProjects } = useAuth();
  const [projectId, setProjectId] = useState<number | "">(activeProjectId ?? "");
  const [data, setData] = useState<ProjectInventoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // افتراضيًا أول مشروع متاح لما تكون القائمة جاهزة (المستخدم يقدر يغيّره من الفلتر)
  useEffect(() => {
    if (projectId === "" && availableProjects.length > 0) {
      setProjectId(availableProjects[0].id);
    }
  }, [availableProjects, projectId]);

  const loadData = useCallback(async () => {
    if (projectId === "") {
      setLoading(false);
      setError(null);
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const resp = await getProjectInventory(Number(projectId));
      setData(resp);
    } catch (err) {
      const msg = getApiError(err);
      setError(msg);
      setData(null);
      toast.error("فشل في تحميل بيانات المخزون");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedProjectName = availableProjects.find((p) => p.id === projectId)?.name ?? null;
  const items = data?.items ?? [];
  const warnings = data?.warnings ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900">
          مخزون المشروع (البيانات من نظام المديرين)
          {selectedProjectName ? (
            <span className="block text-sm font-semibold text-slate-500 mt-1">
              المشروع: {selectedProjectName}
            </span>
          ) : null}
        </h1>
        <div className="flex items-center gap-2">
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : "")}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-400"
            title="اختيار المشروع"
          >
            <option value="">اختر المشروع…</option>
            {availableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => void loadData()}
            disabled={loading || projectId === ""}
            className="p-2 bg-white border rounded-lg hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
            title="تحديث المخزون"
          >
            <RefreshCw size={20} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </div>

      {projectId === "" ? (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-sm">
          اختر مشروعاً من الفلتر بالأعلى لعرض مخزونه.
        </div>
      ) : loading ? (
        <div className="p-8 flex justify-center items-center gap-2">
          <RefreshCw size={24} className="animate-spin" />
          <span className="text-sm text-slate-600">جاري تحميل المخزون...</span>
        </div>
      ) : error ? (
        <div className="p-5 bg-red-50 border border-red-200 rounded-xl">
          <div className="flex items-start gap-2 text-red-800">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-bold">تعذّر تحميل بيانات المخزون</p>
              <p className="text-xs mt-1 text-red-700">{error}</p>
              <p className="text-[11px] mt-1 text-red-600">
                البيانات تُجلب من نظام المديرين عبر خادم EFMS. إن استمر الفشل فراجع اتصال نظام المديرين.
              </p>
            </div>
          </div>
          <button
            onClick={() => void loadData()}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-bold hover:bg-red-700 transition-colors"
          >
            <RefreshCw size={15} />
            إعادة المحاولة
          </button>
        </div>
      ) : (
        <>
          {warnings.length > 0 && (
            <div className="space-y-2">
              {warnings.map((w, i) => (
                <div
                  key={`${w.code}-${i}`}
                  className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs"
                >
                  <WifiOff size={15} className="mt-0.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          )}

          {data?.fetchedAt && (
            <div className="text-[11px] text-slate-400">
              آخر جلب للبيانات: {new Date(data.fetchedAt).toLocaleString("ar-EG")} — وقت الجلب من هذا الخادم،
              وليس بالضرورة وقت تحديث المخزون في نظام المديرين.
            </div>
          )}

          {items.length === 0 ? (
            <div className="p-8 bg-white border border-dashed border-slate-300 rounded-xl text-center">
              <p className="text-sm font-semibold text-slate-700">لا توجد أصناف مخزون لهذا المشروع</p>
              <p className="text-xs text-slate-500 mt-1">
                لم يرجع نظام المديرين أي أصناف للمخازن المرتبطة بهذا المشروع حالياً.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto shadow-sm">
              <table className="w-full text-right">
                <thead className="bg-slate-50 border-b">
                  <tr>
                    <th className="px-4 py-3 text-sm font-bold text-slate-600">الصنف</th>
                    <th className="px-4 py-3 text-sm font-bold text-slate-600">المخزن</th>
                    <th className="px-4 py-3 text-sm font-bold text-slate-600">الوحدة</th>
                    <th className="px-4 py-3 text-sm font-bold text-slate-600">الكمية المصروفة</th>
                    <th className="px-4 py-3 text-sm font-bold text-slate-600">الكمية المستهلكة</th>
                    <th className="px-4 py-3 text-sm font-bold text-slate-600">الرصيد المتبقي</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-sm text-slate-700 font-medium">{item.itemName}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">{item.storageName ?? item.storageId}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">{item.unit ?? "—"}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">{item.initialBalance}</td>
                      <td className="px-4 py-3 text-sm text-slate-600">
                        {item.consumed === null ? "غير متاحة" : item.consumed}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-indigo-600">
                        {item.remaining === null ? "غير متاحة" : item.remaining}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
