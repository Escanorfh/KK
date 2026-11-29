"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Button, Input, Select, Alert, Badge } from "@/components/ui";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { Permit, ReferenceData } from "@/lib/types";

interface Filters { q: string; projectId: string; sectorId: string; requestingEntityId: string; dateFrom: string; dateTo: string; }

const emptyFilters: Filters = { q: "", projectId: "", sectorId: "", requestingEntityId: "", dateFrom: "", dateTo: "" };

export default function PermitsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Permit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [refs, setRefs] = useState<{ projects: ReferenceData[]; sectors: ReferenceData[]; entities: ReferenceData[] } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; permit: Permit } | null>(null);

  const loadRefs = async () => {
    const [projects, sectors, entities] = await Promise.all([
      apiFetch<{ data: ReferenceData[] }>("/api/reference-data/projects"),
      apiFetch<{ data: ReferenceData[] }>("/api/reference-data/sectors"),
      apiFetch<{ data: ReferenceData[] }>("/api/reference-data/requesting-entities"),
    ]);
    setRefs({ projects: projects.data, sectors: sectors.data, entities: entities.data });
  };

  const load = useCallback(async (f: Filters = filters) => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (f.q) params.set("q", f.q);
      if (f.projectId) params.set("projectId", f.projectId);
      if (f.sectorId) params.set("sectorId", f.sectorId);
      if (f.requestingEntityId) params.set("requestingEntityId", f.requestingEntityId);
      if (f.dateFrom) params.set("dateFrom", f.dateFrom);
      if (f.dateTo) params.set("dateTo", f.dateTo);
      const res = await apiFetch<{ data: Permit[]; total: number }>(`/api/permits?${params.toString()}`);
      setRows(res.data);
      setTotal(res.total);
    } catch (err) { setError(getErrorMessage(err)); }
    finally { setLoading(false); }
  }, [filters]);

  useEffect(() => { loadRefs().catch((e) => setError(getErrorMessage(e))); }, []);
  useEffect(() => { load(filters); }, []); // initial

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    return () => { window.removeEventListener("click", close); window.removeEventListener("scroll", close, true); };
  }, []);

  function onFilterChange<K extends keyof Filters>(k: K, v: Filters[K]) {
    setFilters((prev) => ({ ...prev, [k]: v }));
  }

  function submitFilters(e: React.FormEvent) { e.preventDefault(); void load(filters); }
  function resetFilters() { setFilters(emptyFilters); void load(emptyFilters); }

  async function deletePermit(permit: Permit) {
    if (!confirm(`هل أنت متأكد من حذف الإذن رقم ${permit.permit_number}؟`)) return;
    try {
      await apiFetch(`/api/permits/${permit.id}`, { method: "DELETE" });
      await load(filters);
    } catch (err) { setError(getErrorMessage(err)); }
  }

  function openMenu(e: React.MouseEvent, permit: Permit) {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, permit });
  }

  function syncBadge(state?: string | null) {
    const map: Record<string, { label: string; tone: "neutral" | "warn" | "ok" | "danger" }> = {
      pending_create: { label: "محفوظ محليًا - بانتظار المزامنة", tone: "warn" },
      pending_update: { label: "تعديل محلي - بانتظار المزامنة", tone: "warn" },
      pending_delete: { label: "حذف محلي - بانتظار المزامنة", tone: "warn" },
      synced: { label: "تمت المزامنة", tone: "ok" },
      conflict: { label: "تعارض - يحتاج مراجعة", tone: "danger" },
      failed: { label: "فشل مزامنة", tone: "danger" },
    };
    if (!state) return <span className="text-slate-400">—</span>;
    const item = map[state] ?? { label: state, tone: "neutral" as const };
    return <Badge tone={item.tone}>{item.label}</Badge>;
  }

  return (
    <AppShell title="عرض بيانات الأذونات" actions={<Button onClick={() => router.push("/permits/new")}>إذن جديد</Button>}>
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}

      <Card className="mb-4">
        <CardBody>
          <form onSubmit={submitFilters} className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Input label="بحث / رقم الإذن" value={filters.q} onChange={(e) => onFilterChange("q", e.target.value)} />
            <Select label="المشروع" value={filters.projectId} onChange={(e) => onFilterChange("projectId", e.target.value)}>
              <option value="">الكل</option>
              {refs?.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Select label="القطاع" value={filters.sectorId} onChange={(e) => onFilterChange("sectorId", e.target.value)}>
              <option value="">الكل</option>
              {refs?.sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Select label="جهة الطلب" value={filters.requestingEntityId} onChange={(e) => onFilterChange("requestingEntityId", e.target.value)}>
              <option value="">الكل</option>
              {refs?.entities.map((en) => <option key={en.id} value={en.id}>{en.name}</option>)}
            </Select>
            <Input label="من تاريخ" type="date" value={filters.dateFrom} onChange={(e) => onFilterChange("dateFrom", e.target.value)} />
            <Input label="إلى تاريخ" type="date" value={filters.dateTo} onChange={(e) => onFilterChange("dateTo", e.target.value)} />
            <div className="md:col-span-3 xl:col-span-6 flex gap-2">
              <Button type="submit">بحث</Button>
              <Button type="button" variant="secondary" onClick={resetFilters}>مسح الفلاتر</Button>
            </div>
          </form>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div className="mb-3 text-sm text-slate-600">النتائج: {total}</div>
          {loading ? <div className="text-slate-600">جارٍ التحميل...</div> : rows.length === 0 ? <div className="text-slate-600">لا توجد أذونات مطابقة.</div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[1000px]">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="text-right py-2 px-2">رقم الإذن</th>
                    <th className="text-right py-2 px-2">التاريخ</th>
                    <th className="text-right py-2 px-2">المشروع</th>
                    <th className="text-right py-2 px-2">القطاع</th>
                    <th className="text-right py-2 px-2">جهة الطلب</th>
                    <th className="text-right py-2 px-2">عدد الأصناف</th>
                    <th className="text-right py-2 px-2">حالة المزامنة</th>
                    <th className="text-right py-2 px-2">المنشئ</th>
                    <th className="text-right py-2 px-2">وقت الإنشاء</th>
                    <th className="text-right py-2 px-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50" onContextMenu={(e) => openMenu(e, p)}>
                      <td className="py-2 px-2 font-medium">{p.permit_number}</td>
                      <td className="py-2 px-2">{p.permit_date}</td>
                      <td className="py-2 px-2">{p.project_name}</td>
                      <td className="py-2 px-2">{p.sector_name ?? "—"}</td>
                      <td className="py-2 px-2">{p.requesting_entity_name}</td>
                      <td className="py-2 px-2">{p.item_count}</td>
                      <td className="py-2 px-2">{syncBadge(p.sync_state)}</td>
                      <td className="py-2 px-2">{p.creator_display_name}</td>
                      <td className="py-2 px-2" dir="ltr">{new Date(p.created_at).toLocaleString("ar-EG")}</td>
                      <td className="py-2 px-2">
                        <div className="flex gap-2">
                          <Button variant="secondary" onClick={() => router.push(`/permits/${p.id}/edit`)}>تعديل</Button>
                          <Button variant="danger" onClick={() => void deletePermit(p)}>حذف</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">يمكنك أيضًا النقر بزر الفأرة الأيمن على الصف لفتح قائمة الإجراءات، أو استخدام أزرار الإجراءات الظاهرة.</p>
        </CardBody>
      </Card>

      {menu && (
        <div className="fixed z-50 bg-white border border-slate-200 rounded shadow-lg py-1 min-w-[160px]" style={{ top: menu.y, left: menu.x }} onClick={(e) => e.stopPropagation()}>
          <button className="block w-full text-right px-4 py-2 text-sm hover:bg-slate-100" onClick={() => { router.push(`/permits/${menu.permit.id}/edit`); setMenu(null); }}>تعديل</button>
          <button className="block w-full text-right px-4 py-2 text-sm text-red-700 hover:bg-red-50" onClick={() => { void deletePermit(menu.permit); setMenu(null); }}>حذف</button>
        </div>
      )}
    </AppShell>
  );
}