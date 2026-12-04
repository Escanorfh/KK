"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Button, Input, Select, Alert, Badge } from "@/components/ui";
import { apiFetch, apiDownload, getErrorMessage, isDesktop } from "@/lib/api";
import { readCachedTextValues, writeCachedTextValues, clearCachedTextValues, type PermitTextValues } from "@/lib/text-cache";

type RowError = { rowNumber: number; field?: string; message: string };
type ValidPermit = {
  groupKey: string; permitNumber: string; permitDate: string; projectName: string; sectorName: string | null;
  requestingEntityName: string; notes: string | null; items: Array<{ itemName: string; quantity: number | null; unitName: string | null; notes: string | null }>; sourceRows: number[];
};
type Preview = {
  operationId: string; templateVersion: string; fileName: string; totalRows: number;
  validPermitCount: number; invalidRowCount: number; errors: RowError[]; validPermits: ValidPermit[]; warnings: string[];
};
type CommitResult = {
  operationId: string; status: string; totalRows: number; validPermitCount: number; invalidRowCount: number;
  acceptedPermitCount: number; rejectedRowCount: number; errors: RowError[]; createdPermitIds: string[];
};
type ImportHistory = { id: string; operation_id: string; status: string; file_name: string | null; total_rows: number; valid_rows: number; invalid_rows: number; accepted_rows: number; rejected_rows: number; created_at: string; user_display_name?: string | null; error_message?: string | null };

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [history, setHistory] = useState<ImportHistory[]>([]);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [exportFilters, setExportFilters] = useState({ dateFrom: "", dateTo: "", projectId: "", sectorText: "", requestingEntityText: "" });
  const [refs, setRefs] = useState<{ projects: any[] }>({ projects: [] });
  const [textValues, setTextValues] = useState<PermitTextValues>({ projects: [], requestingEntities: [], sectors: [], itemNames: [], itemCodes: [], equipmentCodes: [], units: [], itemNotes: [], permitNotes: [] });

  async function loadHistory() {
    setHistoryLoading(true);
    try {
      const res = await apiFetch<{ data: ImportHistory[]; total: number }>("/api/excel/import/history?limit=20&offset=0");
      setHistory(res.data ?? []);
    } catch (e) { /* non-blocking */ } finally { setHistoryLoading(false); }
  }

  async function loadRefs() {
    try {
      const p = await apiFetch<any>("/api/reference-data/projects");
      setRefs({ projects: p.data ?? [] });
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

  useEffect(() => { void loadHistory(); void loadRefs(); void loadTextValues(); }, []);

  async function downloadTemplate() {
    setError(null);
    try { await apiDownload("/api/excel/template"); }
    catch (e) { setError(getErrorMessage(e)); }
  }

  async function doPreview() {
    if (!file) { setError("يرجى اختيار ملف إكسل أولاً."); return; }
    setLoading(true); setError(null); setInfo(null); setResult(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const operationId = crypto.randomUUID();
      fd.append("operationId", operationId);
      const res = await apiFetch<{ data: Preview }>("/api/excel/import/preview", { method: "POST", body: fd });
      setPreview(res.data);
      if (res.data.errors.length > 0) setInfo("تمت معاينة الملف. توجد صفوف غير صالحة — يمكنك استيراد الصفوف الصالحة فقط أو إلغاء العملية.");
      else setInfo("تمت معاينة الملف بنجاح. راجع البيانات ثم أكد الاستيراد.");
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setLoading(false); }
  }

  async function doCommit(mode: "cancel" | "import_valid") {
    if (!file || !preview) return;
    if (mode === "import_valid" && !confirm(`سيتم استيراد ${preview.validPermitCount} إذن صالح. هل تريد المتابعة؟`)) return;
    if (mode === "cancel" && !confirm("هل تريد إلغاء عملية الاستيراد؟ لن يتم حفظ أي بيانات.")) return;
    setLoading(true); setError(null); setInfo(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("operationId", preview.operationId);
      fd.append("mode", mode);
      const res = await apiFetch<{ data: CommitResult }>("/api/excel/import/commit", { method: "POST", body: fd });
      setResult(res.data);
      setPreview(null);
      setFile(null);
      clearCachedTextValues();
      await Promise.all([loadHistory(), loadTextValues()]);
      if (res.data.status === "committed") setInfo(`تم الاستيراد بنجاح. عدد الأذونات المقبولة: ${res.data.acceptedPermitCount}. الصفوف المرفوضة: ${res.data.rejectedRowCount}.`);
      if (res.data.status === "cancelled") setInfo("تم إلغاء عملية الاستيراد ولم يتم حفظ أي بيانات.");
      if (res.data.status === "failed") setError("فشل الاستيراد: لا توجد صفوف صالحة.");
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setLoading(false); }
  }

  async function doExport() {
    setError(null);
    try {
      const params = new URLSearchParams();
      if (exportFilters.dateFrom) params.set("dateFrom", exportFilters.dateFrom);
      if (exportFilters.dateTo) params.set("dateTo", exportFilters.dateTo);
      if (exportFilters.projectId) params.set("projectId", exportFilters.projectId);
      if (exportFilters.sectorText) params.set("sectorText", exportFilters.sectorText);
      if (exportFilters.requestingEntityText) params.set("requestingEntityText", exportFilters.requestingEntityText);
      await apiDownload(`/api/excel/export/permits?${params.toString()}`);
    } catch (e) { setError(getErrorMessage(e)); }
  }

  return (
    <AppShell title="مركز Excel للاستيراد والتصدير">
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      {info && <div className="mb-4"><Alert type="success" message={info} /></div>}
      {isDesktop() && <div className="mb-4"><Alert type="info" message="أنت في وضع سطح المكتب: عند عدم الاتصال يتم الاستيراد/التصدير محليًا، وستتم مزامنة الأذونات المستوردة تلقائيًا عند توفر الاتصال." /></div>}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardBody>
            <h2 className="text-lg font-semibold mb-3">قالب الاستيراد</h2>
            <p className="text-sm text-slate-600 mb-3">قم بتنزيل قالب Excel العربي (v1) وتعبئته ثم رفعه للمعاينة قبل الحفظ.</p>
            <Button variant="secondary" onClick={() => void downloadTemplate()}>تنزيل القالب</Button>
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <h2 className="text-lg font-semibold mb-3">تصدير الأذونات</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="من تاريخ" type="date" value={exportFilters.dateFrom} onChange={(e) => setExportFilters({ ...exportFilters, dateFrom: e.target.value })} />
              <Input label="إلى تاريخ" type="date" value={exportFilters.dateTo} onChange={(e) => setExportFilters({ ...exportFilters, dateTo: e.target.value })} />
              <Select label="المشروع" value={exportFilters.projectId} onChange={(e) => setExportFilters({ ...exportFilters, projectId: e.target.value })}><option value="">الكل</option>{refs.projects.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
              <Input label="القطاع" list="export-sector-options" value={exportFilters.sectorText} onChange={(e) => setExportFilters({ ...exportFilters, sectorText: e.target.value })} placeholder="الكل" />
              <Input label="جهة الطالب" list="export-entity-options" value={exportFilters.requestingEntityText} onChange={(e) => setExportFilters({ ...exportFilters, requestingEntityText: e.target.value })} placeholder="الكل" />
            </div>
            <datalist id="export-sector-options">
              {textValues.sectors.map((value) => <option key={value} value={value} />)}
            </datalist>
            <datalist id="export-entity-options">
              {textValues.requestingEntities.map((value) => <option key={value} value={value} />)}
            </datalist>
            <div className="mt-3"><Button variant="secondary" onClick={() => void doExport()}>تصدير Excel</Button></div>
          </CardBody>
        </Card>
      </div>

      <Card className="mt-4">
        <CardBody>
          <h2 className="text-lg font-semibold mb-3">استيراد أذونات من Excel</h2>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="block flex-1">
              <span className="mb-1 block text-sm font-medium text-slate-700">ملف Excel (.xlsx)</span>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block w-full text-sm" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setResult(null); }} />
            </label>
            <Button onClick={() => void doPreview()} disabled={loading || !file}>{loading ? "جارٍ المعالجة..." : "معاينة الاستيراد"}</Button>
          </div>

          {preview && (
            <div className="mt-5 space-y-4">
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded border border-slate-200 p-3"><div className="text-xs text-slate-500">إجمالي الصفوف</div><div className="text-xl font-bold">{preview.totalRows}</div></div>
                <div className="rounded border border-green-200 bg-green-50 p-3"><div className="text-xs text-green-700">أذونات صالحة</div><div className="text-xl font-bold text-green-800">{preview.validPermitCount}</div></div>
                <div className="rounded border border-red-200 bg-red-50 p-3"><div className="text-xs text-red-700">صفوف غير صالحة</div><div className="text-xl font-bold text-red-800">{preview.invalidRowCount}</div></div>
                <div className="rounded border border-slate-200 p-3"><div className="text-xs text-slate-500">إصدار القالب</div><div className="text-xl font-bold">{preview.templateVersion}</div></div>
              </div>

              {preview.warnings.length > 0 && <Alert type="info" message={preview.warnings.slice(0, 5).join(" | ")} />}
              {preview.errors.length > 0 && (
                <div>
                  <h3 className="font-medium text-red-700 mb-2">الأخطاء ({preview.errors.length})</h3>
                  <div className="overflow-x-auto max-h-64 border rounded">
                    <table className="w-full text-sm"><thead><tr className="border-b bg-slate-50"><th className="text-right p-2">الصف</th><th className="text-right p-2">الحقل</th><th className="text-right p-2">الخطأ</th></tr></thead>
                      <tbody>{preview.errors.slice(0, 200).map((e, i) => <tr key={i} className="border-b"><td className="p-2">{e.rowNumber}</td><td className="p-2">{e.field ?? "—"}</td><td className="p-2">{e.message}</td></tr>)}</tbody>
                    </table>
                  </div>
                </div>
              )}

              {preview.validPermits.length > 0 && (
                <div>
                  <h3 className="font-medium text-green-700 mb-2">الأذونات الصالحة للمعاينة ({preview.validPermits.length})</h3>
                  <div className="overflow-x-auto max-h-64 border rounded">
                    <table className="w-full text-sm"><thead><tr className="border-b bg-slate-50"><th className="text-right p-2">رقم الإذن</th><th className="text-right p-2">التاريخ</th><th className="text-right p-2">المشروع</th><th className="text-right p-2">جهة الطالب</th><th className="text-right p-2">عدد الأصناف</th></tr></thead>
                      <tbody>{preview.validPermits.slice(0, 100).map((p, i) => <tr key={i} className="border-b"><td className="p-2">{p.permitNumber}</td><td className="p-2">{p.permitDate}</td><td className="p-2">{p.projectName}</td><td className="p-2">{p.requestingEntityName}</td><td className="p-2">{p.items.length}</td></tr>)}</tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void doCommit("import_valid")} disabled={loading || preview.validPermitCount === 0}>{loading ? "جارٍ الحفظ..." : `استيراد الصفوف الصالحة (${preview.validPermitCount})`}</Button>
                <Button variant="danger" onClick={() => void doCommit("cancel")} disabled={loading}>إلغاء الاستيراد</Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      <Card className="mt-4">
        <CardBody>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">سجل عمليات الاستيراد</h2>
            <Button variant="secondary" onClick={() => void loadHistory()} disabled={historyLoading}>تحديث</Button>
          </div>
          {historyLoading ? <div className="text-slate-600">جارٍ التحميل...</div> : history.length === 0 ? <div className="text-slate-600">لا توجد عمليات استيراد مسجلة.</div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[900px]"><thead><tr className="border-b text-slate-600"><th className="text-right p-2">الوقت</th><th className="text-right p-2">الملف</th><th className="text-right p-2">الحالة</th><th className="text-right p-2">إجمالي</th><th className="text-right p-2">صالح</th><th className="text-right p-2">غير صالح</th><th className="text-right p-2">مقبول</th><th className="text-right p-2">المستخدم</th></tr></thead>
                <tbody>{history.map((h) => <tr key={h.id || h.operation_id} className="border-b"><td className="p-2" dir="ltr">{new Date(h.created_at).toLocaleString("ar-EG")}</td><td className="p-2">{h.file_name ?? "—"}</td><td className="p-2"><Badge tone={h.status === "committed" ? "ok" : h.status === "cancelled" ? "warn" : h.status === "failed" ? "danger" : "neutral"}>{h.status}</Badge></td><td className="p-2">{h.total_rows}</td><td className="p-2">{h.valid_rows}</td><td className="p-2">{h.invalid_rows}</td><td className="p-2">{h.accepted_rows}</td><td className="p-2">{h.user_display_name ?? "—"}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </AppShell>
  );
}
