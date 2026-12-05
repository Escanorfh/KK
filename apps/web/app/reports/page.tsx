"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Button, Input, Select, Alert } from "@/components/ui";
import { apiFetch, apiDownload, getErrorMessage, isDesktop } from "@/lib/api";
import { readCachedTextValues, writeCachedTextValues, type PermitTextValues } from "@/lib/text-cache";

type Row = { id?: string; name?: string; item_name?: string; unit_name?: string; period?: string; permit_count?: number; occurrence_count?: number; total_quantity?: number; item_count?: number };
type Report = {
  filters: Record<string, string | undefined>;
  totalPermits: number;
  byProject: Row[];
  bySector: Row[];
  byRequestingEntity: Row[];
  topItemNames: Row[];
  quantityByUnit: Row[];
  dailyCounts: Row[];
  monthlyCounts: Row[];
  notes: string[];
  isLocal?: boolean;
};

const emptyFilters = { dateFrom: "", dateTo: "", projectText: "", sectorText: "", requestingEntityText: "", creatorId: "" };

function CountTable({ title, rows, countKey = "permit_count" }: { title: string; rows: Row[]; countKey?: "permit_count" | "occurrence_count" | "item_count" | "total_quantity" }) {
  return (
    <div>
      <h3 className="font-semibold mb-2">{title}</h3>
      {rows.length === 0 ? <div className="text-sm text-slate-500">لا توجد بيانات مطابقة.</div> : (
        <div className="space-y-2">
          {rows.slice(0, 20).map((r, i) => {
            const label = r.name ?? r.item_name ?? r.unit_name ?? r.period ?? "—";
            const count = Number(r[countKey] ?? 0);
            const max = Math.max(...rows.map((x) => Number(x[countKey] ?? 0)), 1);
            return (
              <div key={`${label}-${i}`}>
                <div className="flex justify-between text-sm mb-1"><span>{label}</span><span className="font-medium">{count}</span></div>
                <div className="h-2 rounded bg-slate-100"><div className="h-2 rounded bg-slate-700" style={{ width: `${(count / max) * 100}%` }} /></div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ReportsPage() {
  const [filters, setFilters] = useState(emptyFilters);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refs, setRefs] = useState<{ projects: any[]; users: any[] }>({ projects: [], users: [] });
  const [textValues, setTextValues] = useState<PermitTextValues>({ projects: [], requestingEntities: [], sectors: [], itemNames: [], itemCodes: [], equipmentCodes: [], units: [], itemNotes: [], permitNotes: [] });

  async function loadRefs() {
    try {
      const [p, u] = await Promise.all([
        apiFetch<any>("/api/reference-data/projects"),
        apiFetch<any>("/api/users").catch(() => ({ data: [] })),
      ]);
      setRefs({ projects: p.data ?? [], users: u.data ?? [] });
    } catch {}
  }

  async function loadTextValues() {
    const cached = readCachedTextValues();
    if (cached) { setTextValues(cached); return; }
    try {
      const res = await apiFetch<{ data: PermitTextValues }>("/api/permits/text-values");
      setTextValues(res.data);
      writeCachedTextValues(res.data);
    } catch {}
  }

  async function load(nextFilters: typeof filters = filters) {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      Object.entries(nextFilters).forEach(([k, v]) => { if (v) params.set(k, v); });
      const res = await apiFetch<{ data: Report }>(`/api/reports/permits?${params.toString()}`);
      setReport(res.data);
    } catch (err) { setError(getErrorMessage(err)); }
    finally { setLoading(false); }
  }

  useEffect(() => { void loadRefs(); void loadTextValues(); void load(emptyFilters); }, []);

  function submit(e: React.FormEvent) { e.preventDefault(); void load(filters); }
  function reset() { setFilters(emptyFilters); void load(emptyFilters); }

  async function exportReport() {
    setError(null);
    try {
      const params = new URLSearchParams();
      if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
      if (filters.dateTo) params.set("dateTo", filters.dateTo);
      if (filters.projectText) params.set("projectText", filters.projectText);
      if (filters.sectorText) params.set("sectorText", filters.sectorText);
      if (filters.requestingEntityText) params.set("requestingEntityText", filters.requestingEntityText);
      await apiDownload(`/api/excel/export/permits?${params.toString()}`);
    } catch (err) { setError(getErrorMessage(err)); }
  }

  return (
    <AppShell title="التقارير التشغيلية">
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {isDesktop() && report?.isLocal && <div className="mb-4"><Alert type="info" message="هذا التقرير مبني على البيانات المحلية المتاحة في هذا الجهاز، وقد يكون غير مكتمل حتى اكتمال المزامنة مع الخادم." /></div>}

      <Card className="mb-4">
        <CardBody>
          <form onSubmit={submit} className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Input label="من تاريخ" type="date" value={filters.dateFrom} onChange={(e) => setFilters({ ...filters, dateFrom: e.target.value })} />
            <Input label="إلى تاريخ" type="date" value={filters.dateTo} onChange={(e) => setFilters({ ...filters, dateTo: e.target.value })} />
            <Input label="المشروع" list="report-project-options" value={filters.projectText} onChange={(e) => setFilters({ ...filters, projectText: e.target.value })} placeholder="الكل" />
            <Input label="القطاع" list="report-sector-options" value={filters.sectorText} onChange={(e) => setFilters({ ...filters, sectorText: e.target.value })} placeholder="الكل" />
            <Input label="جهة الطالب" list="report-entity-options" value={filters.requestingEntityText} onChange={(e) => setFilters({ ...filters, requestingEntityText: e.target.value })} placeholder="الكل" />
            <Select label="المنشئ" value={filters.creatorId} onChange={(e) => setFilters({ ...filters, creatorId: e.target.value })}><option value="">الكل</option>{refs.users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</Select>
            <div className="md:col-span-3 xl:col-span-6 flex gap-2 flex-wrap">
              <Button type="submit" disabled={loading}>{loading ? "جارٍ الحساب..." : "تطبيق الفلاتر"}</Button>
              <Button type="button" variant="secondary" onClick={reset}>مسح الفلاتر</Button>
              <Button type="button" variant="secondary" onClick={() => void exportReport()}>تصدير البيانات المفلترة</Button>
            </div>
          </form>
          <datalist id="report-project-options">
            {textValues.projects.map((value) => <option key={value} value={value} />)}
          </datalist>
          <datalist id="report-sector-options">
            {textValues.sectors.map((value) => <option key={value} value={value} />)}
          </datalist>
          <datalist id="report-entity-options">
            {textValues.requestingEntities.map((value) => <option key={value} value={value} />)}
          </datalist>
        </CardBody>
      </Card>

      {loading && !report ? <div className="text-slate-600">جارٍ تحميل التقرير...</div> : report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mb-4">
            <Card><CardBody><div className="text-sm text-slate-500">إجمالي الأذونات</div><div className="mt-2 text-3xl font-bold">{report.totalPermits}</div></CardBody></Card>
            <Card><CardBody><div className="text-sm text-slate-500">عدد المشاريع</div><div className="mt-2 text-3xl font-bold">{report.byProject.length}</div></CardBody></Card>
            <Card><CardBody><div className="text-sm text-slate-500">عدد القطاعات</div><div className="mt-2 text-3xl font-bold">{report.bySector.length}</div></CardBody></Card>
            <Card><CardBody><div className="text-sm text-slate-500">الأصناف الأكثر تسجيلًا</div><div className="mt-2 text-3xl font-bold">{report.topItemNames.length}</div></CardBody></Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card><CardBody><CountTable title="الأذونات حسب المشروع" rows={report.byProject} /></CardBody></Card>
            <Card><CardBody><CountTable title="الأذونات حسب القطاع" rows={report.bySector} /></CardBody></Card>
            <Card><CardBody><CountTable title="الأذونات حسب جهة الطالب" rows={report.byRequestingEntity} /></CardBody></Card>
            <Card><CardBody><CountTable title="الأصناف الأكثر تسجيلًا" rows={report.topItemNames} countKey="occurrence_count" /></CardBody></Card>
            <Card><CardBody><CountTable title="إجمالي الكمية حسب الوحدة" rows={report.quantityByUnit} countKey="total_quantity" /></CardBody></Card>
            <Card><CardBody><CountTable title="عدد الأذونات حسب اليوم" rows={report.dailyCounts} /></CardBody></Card>
            <Card><CardBody><CountTable title="عدد الأذونات حسب الشهر" rows={report.monthlyCounts} /></CardBody></Card>
          </div>

          {report.notes?.length > 0 && (
            <div className="mt-4"><Alert type="info" message={report.notes.join(" | ")} /></div>
          )}
        </>
      )}
    </AppShell>
  );
}
