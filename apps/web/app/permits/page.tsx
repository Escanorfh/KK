"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Button, Input, Select, Alert, Badge } from "@/components/ui";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { Permit, ReferenceData } from "@/lib/types";
import { readCachedTextValues, writeCachedTextValues, clearCachedTextValues, type PermitTextValues } from "@/lib/text-cache";

interface Filters {
  q: string;
  projectId: string;
  sectorText: string;
  requestingEntityText: string;
  dateFrom: string;
  dateTo: string;
  itemName: string;
  itemCode: string;
  equipmentCode: string;
  unit: string;
  quantityFrom: string;
  quantityTo: string;
}

const emptyFilters: Filters = {
  q: "",
  projectId: "",
  sectorText: "",
  requestingEntityText: "",
  dateFrom: "",
  dateTo: "",
  itemName: "",
  itemCode: "",
  equipmentCode: "",
  unit: "",
  quantityFrom: "",
  quantityTo: "",
};

interface ItemDisplayRow {
  key: string;
  permitId: string;
  permitNumber: string;
  permitDate: string;
  project: string;
  sector: string;
  entity: string;
  itemName: string;
  itemCode: string;
  equipmentCode: string;
  quantity: number | null;
  unit: string;
}

export default function PermitsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Permit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [refs, setRefs] = useState<{ projects: ReferenceData[] } | null>(null);
  const [textValues, setTextValues] = useState<PermitTextValues>({ projects: [], requestingEntities: [], sectors: [], itemNames: [], itemCodes: [], equipmentCodes: [], units: [], itemNotes: [], permitNotes: [] });
  const [menu, setMenu] = useState<{ x: number; y: number; permit: Permit } | null>(null);
  const [view, setView] = useState<"permits" | "items">("items");

  const loadRefs = async () => {
    const projects = await apiFetch<{ data: ReferenceData[] }>("/api/reference-data/projects");
    setRefs({ projects: projects.data });
  };

  const loadTextValues = async () => {
    const cached = readCachedTextValues();
    if (cached) { setTextValues(cached); return; }
    try {
      const res = await apiFetch<{ data: PermitTextValues }>("/api/permits/text-values");
      setTextValues(res.data);
      writeCachedTextValues(res.data);
    } catch {
      // Suggestions are optional.
    }
  };

  const load = useCallback(async (f: Filters = filters) => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (f.q) params.set("q", f.q);
      if (f.projectId) params.set("projectId", f.projectId);
      if (f.sectorText) params.set("sectorText", f.sectorText);
      if (f.requestingEntityText) params.set("requestingEntityText", f.requestingEntityText);
      if (f.dateFrom) params.set("dateFrom", f.dateFrom);
      if (f.dateTo) params.set("dateTo", f.dateTo);
      params.set("includeItems", "true");
      const res = await apiFetch<{ data: Permit[]; total: number }>(`/api/permits?${params.toString()}`);
      setRows(res.data);
      setTotal(res.total);
    } catch (err) { setError(getErrorMessage(err)); }
    finally { setLoading(false); }
  }, [filters]);

  useEffect(() => { loadRefs().catch((e) => setError(getErrorMessage(e))); }, []);
  useEffect(() => { void loadTextValues(); }, []);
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
      clearCachedTextValues();
      await Promise.all([load(filters), loadTextValues()]);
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

  const itemRows: ItemDisplayRow[] = rows.flatMap((p) => {
    const items = p.items ?? [];
    if (items.length === 0) {
      return [{
        key: `${p.id}:empty`,
        permitId: p.id,
        permitNumber: p.permit_number,
        permitDate: p.permit_date,
        project: p.project_name,
        sector: p.sector_name ?? p.sector_text ?? "—",
        entity: p.requesting_entity_name,
        itemName: "—",
        itemCode: "—",
        equipmentCode: "—",
        quantity: null,
        unit: "—",
      }];
    }
    return items.map((it, idx) => ({
      key: `${p.id}:${it.id ?? it.line_number ?? idx}`,
      permitId: p.id,
      permitNumber: p.permit_number,
      permitDate: p.permit_date,
      project: p.project_name,
      sector: p.sector_name ?? p.sector_text ?? "—",
      entity: p.requesting_entity_name,
      itemName: it.item_name,
      itemCode: it.item_code ?? "—",
      equipmentCode: it.equipment_code ?? "—",
      quantity: it.quantity,
      unit: it.unit_text ?? "—",
    }));
  });

  const filteredItemRows = itemRows.filter((r) => {
    if (filters.itemName.trim() && !r.itemName.toLowerCase().includes(filters.itemName.trim().toLowerCase())) return false;
    if (filters.itemCode.trim() && !(r.itemCode !== "—" && r.itemCode.toLowerCase().includes(filters.itemCode.trim().toLowerCase()))) return false;
    if (filters.equipmentCode.trim() && !(r.equipmentCode !== "—" && r.equipmentCode.toLowerCase().includes(filters.equipmentCode.trim().toLowerCase()))) return false;
    if (filters.unit.trim() && !(r.unit !== "—" && r.unit.toLowerCase().includes(filters.unit.trim().toLowerCase()))) return false;
    const min = filters.quantityFrom.trim() === "" ? null : Number(filters.quantityFrom);
    const max = filters.quantityTo.trim() === "" ? null : Number(filters.quantityTo);
    if ((min !== null && Number.isNaN(min)) || (max !== null && Number.isNaN(max))) return false;
    if (min !== null && (r.quantity === null || r.quantity < min)) return false;
    if (max !== null && (r.quantity === null || r.quantity > max)) return false;
    return true;
  });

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
            <Input label="القطاع" list="permits-sector-options" value={filters.sectorText} onChange={(e) => onFilterChange("sectorText", e.target.value)} placeholder="الكل" />
            <Input label="جهة الطلب" list="permits-entity-options" value={filters.requestingEntityText} onChange={(e) => onFilterChange("requestingEntityText", e.target.value)} placeholder="الكل" />
            <Input label="من تاريخ" type="date" value={filters.dateFrom} onChange={(e) => onFilterChange("dateFrom", e.target.value)} />
            <Input label="إلى تاريخ" type="date" value={filters.dateTo} onChange={(e) => onFilterChange("dateTo", e.target.value)} />
            <Input label="اسم الصنف" value={filters.itemName} onChange={(e) => onFilterChange("itemName", e.target.value)} placeholder="جميع الأصناف" />
            <Input label="كود الصنف" value={filters.itemCode} onChange={(e) => onFilterChange("itemCode", e.target.value)} placeholder="جميع أكواد الأصناف" />
            <Input label="كود المعدة" value={filters.equipmentCode} onChange={(e) => onFilterChange("equipmentCode", e.target.value)} placeholder="جميع أكواد المعدات" />
            <Input label="الوحدة" value={filters.unit} onChange={(e) => onFilterChange("unit", e.target.value)} placeholder="جميع الوحدات" />
            <Input label="الكمية من" type="number" min="0" step="any" value={filters.quantityFrom} onChange={(e) => onFilterChange("quantityFrom", e.target.value)} placeholder="0" />
            <Input label="الكمية إلى" type="number" min="0" step="any" value={filters.quantityTo} onChange={(e) => onFilterChange("quantityTo", e.target.value)} placeholder="غير محدود" />
            <div className="md:col-span-3 xl:col-span-6 flex gap-2">
              <Button type="submit">بحث</Button>
              <Button type="button" variant="secondary" onClick={resetFilters}>مسح الفلاتر</Button>
            </div>
          </form>
          <datalist id="permits-sector-options">
            {textValues.sectors.map((value) => <option key={value} value={value} />)}
          </datalist>
          <datalist id="permits-entity-options">
            {textValues.requestingEntities.map((value) => <option key={value} value={value} />)}
          </datalist>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm text-slate-600">
              {view === "items" ? `الأصناف: ${filteredItemRows.length} • الأذون: ${rows.length}` : `النتائج: ${total}`}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant={view === "items" ? "primary" : "secondary"} onClick={() => setView("items")}>الأصناف</Button>
              <Button type="button" variant={view === "permits" ? "primary" : "secondary"} onClick={() => setView("permits")}>الأذون</Button>
            </div>
          </div>
          {loading ? <div className="text-slate-600">جارٍ التحميل...</div> : rows.length === 0 ? <div className="text-slate-600">لا توجد أذونات مطابقة.</div> : view === "items" ? (
            filteredItemRows.length === 0 ? (
              <div className="text-slate-600">
                {itemRows.length === 0 ? "لا توجد أصناف في الأذون المطلوبة." : "لا توجد أصناف تطابق الفلاتر."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[1400px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="text-right py-2 px-2">رقم الإذن</th>
                      <th className="text-right py-2 px-2">التاريخ</th>
                      <th className="text-right py-2 px-2">المشروع</th>
                      <th className="text-right py-2 px-2">القطاع</th>
                      <th className="text-right py-2 px-2">جهة الطلب</th>
                      <th className="text-right py-2 px-2">اسم الصنف</th>
                      <th className="text-right py-2 px-2">كود الصنف</th>
                      <th className="text-right py-2 px-2">كود المعدة</th>
                      <th className="text-right py-2 px-2">الكمية</th>
                      <th className="text-right py-2 px-2">الوحدة</th>
                      <th className="text-right py-2 px-2">إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItemRows.map((r) => (
                      <tr key={r.key} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="py-2 px-2 font-medium">{r.permitNumber}</td>
                        <td className="py-2 px-2">{r.permitDate}</td>
                        <td className="py-2 px-2">{r.project}</td>
                        <td className="py-2 px-2">{r.sector}</td>
                        <td className="py-2 px-2">{r.entity}</td>
                        <td className="py-2 px-2">{r.itemName}</td>
                        <td className="py-2 px-2">{r.itemCode}</td>
                        <td className="py-2 px-2">{r.equipmentCode}</td>
                        <td className="py-2 px-2 text-left">{r.quantity ?? "—"}</td>
                        <td className="py-2 px-2">{r.unit}</td>
                        <td className="py-2 px-2">
                          <Button variant="ghost" onClick={() => router.push(`/permits/${r.permitId}/edit`)}>تعديل</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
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