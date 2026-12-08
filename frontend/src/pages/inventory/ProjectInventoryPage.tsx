import { useEffect, useMemo, useState } from "react";
import {
  listDispenseItems,
  listDispenseRequests,
  listManagersProjects,
  getDispenseRequest,
  type DispenseRequest,
  type FlatDispenseItem,
  type ManagersProjectOption,
} from "@/services/projectInventoryService";
import { useAuth } from "@/context/AuthContext";
import { getApiError } from "@/lib/api";
import { RefreshCw, Loader2, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;

function normName(v: string | null | undefined): string {
  return (v ?? "").trim().toLowerCase().replace(/[\s\-_]+/g, "");
}

const thCls = "px-4 py-3 text-sm font-bold text-slate-600 whitespace-nowrap";
const tdCls = "px-4 py-3 text-sm";

function statusCls(status: string | null): string {
  switch ((status ?? "").toLowerCase()) {
    case "completed":
      return "bg-emerald-50 text-emerald-700 border border-emerald-200";
    case "pending":
      return "bg-amber-50 text-amber-700 border border-amber-200";
    case "cancelled":
    case "canceled":
      return "bg-rose-50 text-rose-700 border border-rose-200";
    default:
      return "bg-slate-100 text-slate-600 border border-slate-200";
  }
}

/**
 * صفحة المخزون — طلبات صرف المواقع (Site Dispense Requests) من نظام المديرين.
 * البيانات تُجلب عبر EFMS Backend (توكن المديرين يبقى على السيرفر).
 */
export default function ProjectInventoryPage() {
  const { activeProjectName, availableProjects } = useAuth();
  const [managersProjects, setManagersProjects] = useState<ManagersProjectOption[]>([]);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [tab, setTab] = useState<"requests" | "items">("requests");
  const [requests, setRequests] = useState<DispenseRequest[]>([]);
  const [items, setItems] = useState<FlatDispenseItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<DispenseRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // مشاريع نظام المديرين + اختيار افتراضي مطابق للمشروع النشط في EFMS
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await listManagersProjects();
        if (cancelled) return;
        setManagersProjects(list);
        const activeEfms = availableProjects.find((p) => p.name === activeProjectName);
        const matched =
          list.find((p) => normName(p.title) === normName(activeProjectName)) ??
          list.find(
            (p) => activeEfms?.code && normName(p.code) === normName(activeEfms.code)
          );
        if (matched) setProjectId(matched.id);
        else if (list.length === 1) setProjectId(list[0].id);
      } catch {
        if (!cancelled) setError("تعذّر تحميل مشاريع نظام المديرين");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectName]);

  const loadAll = async () => {
    if (projectId == null) return;
    setLoading(true);
    setError(null);
    try {
      const [reqRes, itemsRes] = await Promise.all([
        listDispenseRequests(projectId),
        listDispenseItems(projectId),
      ]);
      setRequests(reqRes.requests);
      setItems(itemsRes.items);
    } catch (e) {
      setError(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPage(1);
    if (projectId != null) void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const openDetail = async (rec: DispenseRequest) => {
    setDetail(rec);
    setDetailLoading(true);
    try {
      const full = await getDispenseRequest(rec.id);
      setDetail(full);
    } catch {
      // نعرض البنود المضمّنة في القائمة عند تعذر جلب التفاصيل
    } finally {
      setDetailLoading(false);
    }
  };

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((r) =>
      [
        r.order_number,
        r.requisition_number,
        r.project_name,
        r.sector,
        r.requesting_entity,
        r.status,
        r.created_by_name,
        r.items_preview,
      ].some((v) => String(v ?? "").toLowerCase().includes(q))
    );
  }, [requests, search]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) =>
      [
        it.order_number,
        it.item_name,
        it.item_code,
        it.equipment_code_name,
        it.project_name,
        it.sector,
      ].some((v) => String(v ?? "").toLowerCase().includes(q))
    );
  }, [items, search]);

  const activeList = tab === "requests" ? filteredRequests : filteredItems;
  const pageCount = Math.max(1, Math.ceil(activeList.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pagedRequests = filteredRequests.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );
  const pagedItems = filteredItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const thSmall = "px-4 py-3 text-sm font-bold text-slate-600 whitespace-nowrap";

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">مخزون المشروع — طلبات صرف المواقع</h1>
          <p className="text-sm text-slate-500 mt-1">
            البيانات من نظام المديرين (Site Dispense Requests) عبر EFMS
          </p>
        </div>
        <button
          onClick={() => void loadAll()}
          disabled={loading || projectId == null}
          className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 text-sm font-semibold disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> تحديث
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center gap-3 flex-wrap">
        <select
          value={projectId ?? ""}
          onChange={(e) => {
            setProjectId(e.target.value ? Number(e.target.value) : null);
            setPage(1);
          }}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white min-w-52"
        >
          <option value="">اختر مشروع المديرين…</option>
          {managersProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
              {p.code ? ` (${p.code})` : ""}
            </option>
          ))}
        </select>

        <div className="relative flex-1 min-w-64 max-w-md">
          <Search
            size={16}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="بحث برقم الطلب أو الصنف أو المعدة أو الجهة…"
            className="w-full border border-slate-300 rounded-lg py-2 pr-9 pl-3 text-sm"
          />
        </div>

        <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1">
          <button
            onClick={() => {
              setTab("requests");
              setPage(1);
            }}
            className={cn(
              "px-3 py-1.5 rounded-md text-sm font-bold",
              tab === "requests" ? "bg-white shadow text-slate-900" : "text-slate-500"
            )}
          >
            طلبات الصرف ({requests.length})
          </button>
          <button
            onClick={() => {
              setTab("items");
              setPage(1);
            }}
            className={cn(
              "px-3 py-1.5 rounded-md text-sm font-bold",
              tab === "items" ? "bg-white shadow text-slate-900" : "text-slate-500"
            )}
          >
            البنود ({items.length})
          </button>
        </div>
      </div>

      {error && !loading && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-sm">
          {error}
        </div>
      )}

      {projectId == null ? (
        <div className="p-8 bg-white border border-slate-200 rounded-xl text-center text-slate-500 text-sm">
          اختر مشروع المديرين من القائمة أعلاه لعرض طلبات الصرف الخاصة به.
        </div>
      ) : loading ? (
        <div className="p-10 bg-white border border-slate-200 rounded-xl flex flex-col items-center gap-3 text-slate-500">
          <Loader2 size={28} className="animate-spin" />
          <span className="text-sm font-semibold">
            جارٍ تحميل طلبات الصرف من نظام المديرين… قد يستغرق ذلك وقتًا
          </span>
        </div>
      ) : tab === "requests" ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className={thSmall}>رقم الطلب</th>
                  <th className={thSmall}>التاريخ</th>
                  <th className={thSmall}>المشروع</th>
                  <th className={thSmall}>القطاع</th>
                  <th className={thSmall}>الجهة الطالبة</th>
                  <th className={thSmall}>الحالة</th>
                  <th className={cn(thSmall, "text-center")}>عدد الأصناف</th>
                  <th className={cn(thSmall, "text-center")}>إجمالي الكمية</th>
                  <th className={thSmall}>المنشئ</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {pagedRequests.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => void openDetail(r)}
                    title="اضغط لعرض تفاصيل طلب الصرف"
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className={cn(tdCls, "font-mono font-semibold text-indigo-600")} dir="ltr">
                      {r.order_number ?? r.id}
                    </td>
                    <td className={cn(tdCls, "font-mono text-xs")} dir="ltr">
                      {r.request_date || "—"}
                    </td>
                    <td className={tdCls}>{r.project_name || "—"}</td>
                    <td className={cn(tdCls, "text-slate-600")}>{r.sector || "—"}</td>
                    <td className={cn(tdCls, "text-slate-600")}>{r.requesting_entity || "—"}</td>
                    <td className={tdCls}>
                      <span
                        className={cn(
                          "inline-block text-[11px] font-bold rounded-full px-2 py-0.5 whitespace-nowrap",
                          statusCls(r.status)
                        )}
                      >
                        {r.status || "—"}
                      </span>
                    </td>
                    <td className={cn(tdCls, "text-center")}>{r.items_count ?? "—"}</td>
                    <td className={cn(tdCls, "text-center font-semibold")}>{r.total_quantity ?? "—"}</td>
                    <td className={cn(tdCls, "text-slate-600")}>{r.created_by_name || "—"}</td>
                  </tr>
                ))}
                {pagedRequests.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-400 text-sm">
                      لا توجد طلبات صرف مطابقة
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b">
                <tr>
                  <th className={thSmall}>رقم الطلب</th>
                  <th className={thSmall}>تاريخ الطلب</th>
                  <th className={thSmall}>المشروع</th>
                  <th className={thSmall}>القطاع</th>
                  <th className={thSmall}>الصنف</th>
                  <th className={thSmall}>الكود</th>
                  <th className={thSmall}>الوحدة</th>
                  <th className={cn(thSmall, "text-center")}>الكمية</th>
                  <th className={thSmall}>المعدة</th>
                  <th className={cn(thSmall, "text-center")}>الرصيد الحالي</th>
                  <th className={thSmall}>ملاحظات</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {pagedItems.map((it) => (
                  <tr key={it.id} className="hover:bg-slate-50">
                    <td className={cn(tdCls, "font-mono font-semibold text-indigo-600")} dir="ltr">
                      {it.order_number ?? it.request_id}
                    </td>
                    <td className={cn(tdCls, "font-mono text-xs")} dir="ltr">
                      {it.request_date || "—"}
                    </td>
                    <td className={tdCls}>{it.project_name || "—"}</td>
                    <td className={cn(tdCls, "text-slate-600")}>{it.sector || "—"}</td>
                    <td className={cn(tdCls, "font-semibold")}>{it.item_name}</td>
                    <td className={cn(tdCls, "font-mono text-xs")} dir="ltr">
                      {it.item_code || "—"}
                    </td>
                    <td className={cn(tdCls, "text-slate-600")}>{it.unit || "—"}</td>
                    <td className={cn(tdCls, "text-center font-semibold")}>{it.quantity ?? "—"}</td>
                    <td className={cn(tdCls, "text-slate-600")}>{it.equipment_code_name || "—"}</td>
                    <td className={cn(tdCls, "text-center")}>{it.current_balance ?? "—"}</td>
                    <td className={cn(tdCls, "text-slate-500 max-w-[170px] truncate")} title={it.notes || ""}>
                      {it.notes || "—"}
                    </td>
                  </tr>
                ))}
                {pagedItems.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-slate-400 text-sm">
                      لا توجد بنود مطابقة
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {projectId != null && !loading && activeList.length > 0 && (
        <div className="flex items-center justify-between flex-wrap gap-3">
          <span className="text-xs text-slate-500">
            إجمالي <b className="text-slate-700">{activeList.length}</b> سجل — صفحة {safePage} من{" "}
            {pageCount}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold disabled:opacity-50"
            >
              السابق
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              disabled={safePage >= pageCount}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold disabled:opacity-50"
            >
              التالي
            </button>
          </div>
        </div>
      )}

      {detail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40"
          onClick={() => setDetail(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 rounded-t-2xl">
              <div>
                <h2 className="text-lg font-extrabold text-slate-800">
                  طلب صرف موقع رقم {detail.order_number ?? detail.id}
                </h2>
                {detailLoading && (
                  <span className="text-xs text-slate-400">جارٍ تحديث التفاصيل…</span>
                )}
              </div>
              <button
                onClick={() => setDetail(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                title="إغلاق"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                {[
                  ["المشروع", detail.project_name],
                  ["القطاع", detail.sector],
                  ["الجهة الطالبة", detail.requesting_entity],
                  ["التاريخ", detail.request_date],
                  ["الحالة", detail.status],
                  ["المنشئ", detail.created_by_name],
                  ["عدد الأصناف", detail.items_count],
                  ["إجمالي الكمية", detail.total_quantity],
                ].map(([label, value]) => (
                  <div key={label} className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-[11px] font-semibold text-slate-400 mb-0.5">{label}</div>
                    <div className="font-semibold text-slate-700">{value ?? "—"}</div>
                  </div>
                ))}
              </div>

              {detail.notes && (
                <div className="text-sm text-slate-600 bg-slate-50 rounded-lg px-4 py-3">
                  <span className="font-bold text-slate-500">ملاحظات: </span>
                  {detail.notes}
                </div>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 border-b">
                      <tr>
                        <th className={thCls}>الصنف</th>
                        <th className={thCls}>الكود</th>
                        <th className={thSmall}>الوحدة</th>
                        <th className={cn(thSmall, "text-center")}>الكمية</th>
                        <th className={thSmall}>المعدة</th>
                        <th className={cn(thSmall, "text-center")}>الرصيد الحالي</th>
                        <th className={thSmall}>التوريد</th>
                        <th className={thSmall}>ملاحظات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {(detail.items ?? []).map((it) => (
                        <tr key={it.id} className="hover:bg-slate-50">
                          <td className={cn(tdCls, "font-semibold")}>{it.item_name}</td>
                          <td className={cn(tdCls, "font-mono text-xs")} dir="ltr">
                            {it.item_code || "—"}
                          </td>
                          <td className={cn(tdCls, "text-slate-600")}>{it.unit || "—"}</td>
                          <td className={cn(tdCls, "text-center font-semibold")}>{it.quantity ?? "—"}</td>
                          <td className={cn(tdCls, "text-slate-600")}>{it.equipment_code_name || "—"}</td>
                          <td className={cn(tdCls, "text-center")}>{it.current_balance ?? "—"}</td>
                          <td className={cn(tdCls, "text-xs whitespace-nowrap")}>
                            {it.local_supply ? "محلي" : it.external_supply ? "خارجي" : "—"}
                          </td>
                          <td className={cn(tdCls, "text-slate-500 max-w-[170px] truncate")} title={it.notes || ""}>
                            {it.notes || "—"}
                          </td>
                        </tr>
                      ))}
                      {(!detail.items || detail.items.length === 0) && (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-slate-400 text-sm">
                            لا توجد بنود في هذا الطلب
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
