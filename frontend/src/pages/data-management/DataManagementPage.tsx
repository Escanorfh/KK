import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import * as XLSX from "xlsx";
import {
  Loader2,
  Download,
  Upload,
  Trash2,
  Database,
  FolderKanban,
  HardHat,
  CalendarDays,
  ClipboardList,
  Droplets,
  Users,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { cn, todayLocal } from "@/lib/utils";
import { api, getApiError, isOfflineError } from "@/lib/api";
import { queueWrite } from "@/lib/offline/queue";
import { useAuth } from "@/context/AuthContext";
import { readDailyLogPreview, extractTitleProjectSector } from "@/lib/excelImport";

type ImportEntity = "projects" | "equipments" | "dailylogs" | "maintenance" | "partschedules";

interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
  warnings?: string[];
}

interface Stats {
  projects: number;
  sectors: number;
  equipment: number;
  dailyLogs: number;
  maintenance: number;
  workParts: number;
  partSchedules: number;
  faults: number;
  users: number;
}

/** ملف واحد جاهز للاستيراد داخل حوار اختيار الشيت. */
interface SheetDialogEntry {
  file: File;
  wb: XLSX.WorkBook;
  sheets: string[];
  chosen: string;
}

interface SheetDialog {
  entity: ImportEntity;
  entries: SheetDialogEntry[];
  /** ملفات تعذر تحليلها في المتصفح — تُرسل للسيرفر بدون تحديد شيت. */
  unparsed: File[];
}

interface ImportLogRow {
  id: number;
  entity: string;
  fileName: string;
  sheetName: string;
  created: number;
  updated: number;
  skipped: number;
  createdAt: string;
}

const normH = (v: unknown): string =>
  String(v ?? "")
    .replace(/[:：]/g, "")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

function pickDefaultSheet(wb: XLSX.WorkBook, entity: ImportEntity, sheets: string[]): string {
  if (entity !== "dailylogs" && entity !== "maintenance") return sheets[0];
  for (const name of sheets) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json(ws, {
      header: 1,
      raw: true,
      defval: "",
      range: "A1:AB8",
    }) as unknown[][];
    const hIdx = rows.findIndex((row) =>
      row.some((c) => {
        const n = normH(c);
        return n === "كود المعده" || n === "الكود" || n === "رقم امر الشغل";
      })
    );
    if (hIdx === -1) continue;
    const cells = new Set<string>();
    // الرؤوس ممكن تكون موزعة على الصفوف حوالين صف الرأس (فوق أو تحت)
    for (const row of [rows[hIdx - 2], rows[hIdx - 1], rows[hIdx], rows[hIdx + 1]]) {
      if (!row) continue;
      for (const c of row) {
        const n = normH(c);
        if (n) cells.add(n);
      }
    }
    const has = (sub: string) => [...cells].some((c) => c.includes(sub));
    const hasDate = cells.has("التاريخ") || cells.has("تاريخ");
    const hasPart = has("صنف");
    const hasWO = has("امر الشغل") || has("نوع الصيانه") || has("الورشه");
    const ok =
      entity === "dailylogs"
        ? hasDate && !hasPart
        : // فورم «work» فيه نوع أمر الشغل بس مش جدول — لازم عمود «التاريخ» فعلي معاه
          hasPart || (hasDate && hasWO);
    if (ok) return name;
  }
  return sheets[0];
}

/** قراءة ملف الاستيراد في المتصفح (CSV كنص، Excel كـ array buffer). */
async function parseWorkbook(file: File): Promise<XLSX.WorkBook> {
  if (/\.csv$/i.test(file.name)) return XLSX.read(await file.text(), { type: "string" });
  return XLSX.read(await file.arrayBuffer(), { type: "array" });
}

/** معاينة أعمدة المشروع/القطاع لشيت day واحد داخل حوار الاستيراد. */
function DailyLogPreviewBox({ entry }: { entry: SheetDialogEntry }) {
  const preview = useMemo(() => {
    const ws = entry.wb.Sheets[entry.chosen];
    if (!ws) return null;
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" }) as unknown[][];
    const p = readDailyLogPreview(rows);
    if (!p) return null;
    const titleVals = extractTitleProjectSector(rows, (p.dataStart ?? 1) - 1);
    return { ...p, titleProject: titleVals.projectName, titleSector: titleVals.sectorName };
  }, [entry.chosen, entry.wb]);
  if (!preview) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-[11px]">
      <p className="font-bold text-slate-700">معاينة أعمدة المشروع/القطاع (Data Day)</p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="text-slate-500">عمود المشروع:</span>{" "}
          <b className="text-slate-800">{preview.projectNameHeader || preview.projectCodeHeader || "—"}</b>
          {preview.projectSamples.length > 0 && (
            <div className="text-slate-400 mt-0.5">أمثلة: {preview.projectSamples.join("، ")}</div>
          )}
        </div>
        <div>
          <span className="text-slate-500">عمود القطاع:</span>{" "}
          <b className="text-slate-800">{preview.sectorHeader || "—"}</b>
          {preview.sectorSamples.length > 0 && (
            <div className="text-slate-400 mt-0.5">أمثلة: {preview.sectorSamples.join("، ")}</div>
          )}
        </div>
      </div>
      {preview.titleProject && !preview.hasProject && (
        <p className="text-slate-600">مشروع الشيت: <b>{preview.titleProject}</b> (سيُستخدم لجميع الصفوف)</p>
      )}
      {preview.titleSector && !preview.hasSector && (
        <p className="text-slate-600">قطاع الشيت: <b>{preview.titleSector}</b> (سيُستخدم لجميع الصفوف)</p>
      )}
      <div className="rounded-md bg-amber-50 border border-amber-200 px-2 py-1.5 text-amber-800">
        {preview.warnings.map((w: string, i: number) => (
          <p key={i}>{w}</p>
        ))}
      </div>
      {!preview.hasProject && !preview.hasSector && (
        <p className="text-amber-700">لا توجد أعمدة مشروع/قطاع — ستبقى القيم غير محددة.</p>
      )}
    </div>
  );
}

const ENTITY_CARDS: {
  entity: ImportEntity;
  title: string;
  desc: string;
  columns: string;
  icon: typeof FolderKanban;
  /** بدل استيراد Excel: زر جلب المشاريع من نظام المدرين (/requisitions/projects) */
  syncManagers?: boolean;
}[] = [
  {
    entity: "projects",
    title: "المشاريع",
    desc: "المشاريع بتتزامن تلقائيًا مع نظام المدرين (‎/requisitions/projects) أول ما السيرفر يشتغل وكل ساعة — الكود أولًا ثم الاسم، والجديد بيتعمل والقديم بيتحدّث. الزر تحت لتحديث فوري",
    columns: "الكود | الاسم | الوصف",
    icon: FolderKanban,
    syncManagers: true,
  },
  {
    entity: "equipments",
    title: "المعدات",
    desc: "تصدير و استيراد سجل المعدات — لو المشروع مش موجود بيتعمل بنفس الاسم",
    columns: "الكود | الاسم | المشروع | القطاع",
    icon: HardHat,
  },
  {
    entity: "dailylogs",
    title: "السجل اليومي (DAY)",
    desc: "يقبل صيغة النظام الحالية وصيغة إكسل القديمة (Sheet2/يومي: الصلاحية، الساعة، الكيلو، المشروع، التاريخ، القطاع) — الكود لو مش موجود بيتعمل معدة بنفس الكود",
    columns: "النظام: التاريخ | كود المعدة | العداد النهاية | ساعات التشغيل | الديزل | نوع الإنتاجية | عدد الإنتاجية | الحالة | ملاحظة الحالة | ملاحظات — أو صيغة قديمة: كود المعدة | الصلاحية | عداد ساعات | الساعة | الكيلو | المشروع: | التاريخ | القطاع",
    icon: CalendarDays,
  },
  {
    entity: "maintenance",
    title: "أوامر الشغل (WORK)",
    desc: "يقبل صيغة النظام الحالية وصيغة الشيت القديمة Sheet3 (RecordID كرقم أمر شغل + الصنف/الكمية بالأعمدة) — رقم أمر الشغل موجود بيتحدّث وإلا بيتعمل جديد",
    columns: "النظام: رقم أمر الشغل | التاريخ | تاريخ الانتهاء | كود المعدة | نوع الأمر | نوع الصيانة | الورشة | العداد | كم العداد | الحالة | نوع العمل | وصف العطل | الإجراء | ملاحظات | الأصناف — أو صيغة قديمة Sheet3 كاملة",
    icon: ClipboardList,
  },
  {
    entity: "partschedules",
    title: "مواعيد الأصناف",
    desc: "فترات تغيير زيت المحرك وفلتر الزيت — تُستخدم في صفحة تنبيهات الزيوت (زيت المحرك افتراضيًا 150 ساعة أو 10,000 كم، فلتر الزيت 300 ساعة)",
    columns: "كود المعدة | الصنف | الفترة | الوحدة | ملاحظات",
    icon: Droplets,
  },
];

export default function DataManagementPage() {
  const [sqliteExportErrors, setSqliteExportErrors] = useState<{ done: boolean; errorCount: number } | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { activeProjectId, availableProjects } = useAuth();
  const [dailyExportProjectId, setDailyExportProjectId] = useState<number | "">(activeProjectId ?? "");
  const [lastResult, setLastResult] = useState<{ entity: string; result: ImportResult } | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [sheetDialog, setSheetDialog] = useState<SheetDialog | null>(null);

  const [imports, setImports] = useState<ImportLogRow[]>([]);
  const [importsError, setImportsError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ImportLogRow | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pendingEntity = useRef<ImportEntity | null>(null);

  const loadImports = useCallback(async () => {
    try {
      const { data } = await api.get<ImportLogRow[]>("/data/imports");
      setImports(data);
      setImportsError(null);
    } catch (err) {
      // سجل الاستيراد ميزة جديدة — لو السيرفر لسه قديم نعرض رسالة بدل ما نحرق الصفحة
      setImportsError(getApiError(err));
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const { data } = await api.get<Stats>("/data/stats");
      setStats(data);
    } catch (err) {
      toast.error(getApiError(err));
    }
  }, []);

  useEffect(() => {
    loadStats();
    loadImports();
  }, [loadStats, loadImports]);

  // فلتر المشروع لتصدير السجل اليومي (بدل مشروع نشط عام)
  useEffect(() => {
    if (dailyExportProjectId === "" && availableProjects.length > 0) {
      setDailyExportProjectId(availableProjects[0].id);
    }
  }, [availableProjects, dailyExportProjectId]);

  const handleExport = async (entity: string) => {
    setBusy(`export:${entity}`);
    try {
      const res = await api.get(`/data/export/${entity}`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${entity}-${todayLocal()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("تم تنزيل الملف");
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(null);
    }
  };

  // زر تصدير كارت «السجل اليومي»: يصدّر المشروع النشط المختار فقط (ملف المشروع XLSM)
  const handleExportActiveDaily = async () => {
    if (dailyExportProjectId === "") {
      toast.error("اختر المشروع من الفلتر أولًا");
      return;
    }
    const projectId = Number(dailyExportProjectId);
    setBusy("export:dailylogs");
    const projectName = availableProjects.find((p) => p.id === projectId)?.name || `مشروع ${projectId}`;
    try {
      const res = await api.get(`/data/export-project/${projectId}`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${projectName} NEW.xlsm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("تم تنزيل ملف المشروع النشط");
    } catch (err) {
      if (isOfflineError(err)) {
        await queueWrite({
          kind: "export-project",
          method: "get",
          url: `/data/export-project/${projectId}`,
          data: { projectName },
        });
        toast("تمت إضافة التصدير إلى قائمة الانتظار — سيتم عند عودة الاتصال", { icon: "📴" });
      } else {
        toast.error(getApiError(err));
      }
    } finally {
      setBusy(null);
    }
  };

  const handleExportSqlite = async () => {
    setBusy("export-sqlite");
    try {
      const res = await api.get("/data/export-sqlite", { responseType: "blob" });
      const errCount = res.headers?.["x-export-errors"] ?? res.headers?.["X-Export-Errors"] ?? 0;
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sarf-export-${todayLocal()}.sqlite`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const n = Number(errCount);
      if (n > 0) {
        toast.error(`تم التصدير ولكن تعذر تصدير ${n} صف/سطر — راجع تقرير الأخطاء أدناه`);
      } else {
        toast.success("تم تصدير كل البيانات إلى SQLite بنجاح");
      }
      setSqliteExportErrors({ done: true, errorCount: n });
    } catch (err) {
      toast.error(getApiError(err));
      setSqliteExportErrors({ done: true, errorCount: 0 });
    } finally {
      setBusy(null);
    }
  };

  const handleExportAllProjects = async () => {
    setBusy("export-all-projects");
    console.log("DEBUG: Starting Export process");
    try {
      const token = localStorage.getItem("efms_token");
      console.log("DEBUG: Fetching projects...");
      const res = await api.get<{ id: number; name: string }[]>("/projects", {
        headers: { 'Authorization': token ? `Bearer ${token}` : '' }
      });
      console.log("DEBUG: Full response:", res);
      console.log("DEBUG: Keys in res.data:", Object.keys(res.data));
      // محاولة البحث عن أي مفتاح يحتوي على مصفوفة
      const projects = Array.isArray(res.data) 
        ? res.data 
        : Object.values(res.data as any).find(v => Array.isArray(v));
      console.log("DEBUG: Projects found:", projects?.length);

      if (!projects || projects.length === 0) {
        toast.error("لا توجد مشاريع للتصدير");
        return;
      }

      for (const p of projects) {
        console.log(`DEBUG: Exporting ${p.name}...`);
        try {
          const res = await api.get(`/data/export-project/${p.id}`, { 
            responseType: "blob",
            headers: { 'Authorization': token ? `Bearer ${token}` : '' }
          });
          console.log(`DEBUG: Exported ${p.name}, size: ${res.data.size}`);
          const url = URL.createObjectURL(res.data);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${p.name} NEW.xlsm`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } catch (err) {
          console.error(`DEBUG: Error exporting ${p.name}:`, err);
          await queueWrite({
            kind: "export-project",
            method: "get",
            url: `/data/export-project/${p.id}`,
            data: { projectName: p.name },
          });
        }
      }
    } catch (err) {
      console.error("DEBUG: Fatal error in export process:", err);
      toast.error("حدث خطأ أثناء التصدير");
    } finally {
      setBusy(null);
      console.log("DEBUG: Export process finished");
    }
  };

  const handleSyncProjects = async () => {
    setBusy("sync-projects");
    try {
      const { data } = await api.post<{
        fetched: number;
        created: number;
        updated: number;
        unchanged: number;
        sectors: { created: number; linked: number; unchanged: number; skipped: number; stale: number; error: string | null };
      }>("/data/sync-projects");
      toast.success(
        `تم جلب ${data.fetched} مشروع من نظام المدرين — ${data.created} جديد، ${data.updated} تحديث، ${data.unchanged} بدون تغيير | قطاعات: ${data.sectors.created} جديد، ${data.sectors.linked} ربط${
          data.sectors.error ? ` — تعذرت مزامنة القطاعات: ${data.sectors.error}` : ""
        }`
      );
      loadStats();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const doImport = async (entity: ImportEntity, file: File, sheet?: string): Promise<ImportResult | null> => {
    setBusy(`import:${entity}`);
    try {
      const form = new FormData();
      form.append("file", file);
      if (sheet) form.append("sheet", sheet);
      const { data } = await api.post<ImportResult>(`/data/import/${entity}`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setLastResult({ entity, result: data });
      toast.success(`تم الاستيراد: ${data.created} جديد — ${data.updated} تحديث — ${data.skipped} تخطي`);
      if (data.warnings?.length) toast(`تحذيرات: ${data.warnings.join(" | ")}`, { duration: 6000 });
      loadStats();
      loadImports();
      return data;
    } catch (err) {
      toast.error(`${file.name}: ${getApiError(err)}`);
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** استيراد دفعة ملفات بالتتابع — فشل ملف لا يوقف الباقي، وفي النهاية ملخص إجمالي. */
  const runImports = async (entity: ImportEntity, queue: { file: File; sheet?: string }[]) => {
    if (queue.length === 0) return;
    let done = 0;
    let failed = 0;
    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const q of queue) {
      const r = await doImport(entity, q.file, q.sheet);
      if (r) {
        done++;
        created += r.created;
        updated += r.updated;
        skipped += r.skipped;
      } else {
        failed++;
      }
    }
    if (queue.length > 1) {
      if (done > 0) {
        toast.success(
          `ملخص الدفعة: نجح ${done} من ${queue.length} ملف — ${created} جديد، ${updated} تحديث، ${skipped} تخطي${
            failed ? ` — فشل ${failed}` : ""
          }`,
          { duration: 8000 }
        );
      } else {
        toast.error(`فشل استيراد كل الملفات (${queue.length})`);
      }
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    const entity = pendingEntity.current;
    if (!files.length || !entity) return;
    setBusy(`import:${entity}`);
    try {
      const entries: SheetDialogEntry[] = [];
      const unparsed: File[] = [];
      for (const file of files) {
        try {
          const wb = await parseWorkbook(file);
          const sheets = wb.SheetNames;
          const chosen = sheets.length > 1 ? pickDefaultSheet(wb, entity, sheets) : sheets[0];
          entries.push({ file, wb, sheets, chosen });
        } catch {
          // نفس سلوك الملف الواحد: لو المتصفح عجز يحلل الملف نكلف السيرفر بالتحديد
          unparsed.push(file);
        }
      }
      if (unparsed.length) {
        toast(`تعذر تحليل ${unparsed.length} ملف في المتصفح — سيجرب السيرفر تحديده: ${unparsed.map((f) => f.name).join("، ")}`, {
          duration: 6000,
        });
      }
      if (!entries.length) {
        if (unparsed.length) await runImports(entity, unparsed.map((file) => ({ file })));
        return;
      }
      const needsDialog = entity === "dailylogs" || entries.some((en) => en.sheets.length > 1);
      if (needsDialog) {
        setSheetDialog({ entity, entries, unparsed });
      } else {
        await runImports(entity, [
          ...entries.map((en) => ({ file: en.file, sheet: en.chosen })),
          ...unparsed.map((file) => ({ file })),
        ]);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async (entity: string, label: string) => {
    if (!window.confirm(`مسح كل بيانات "${label}" نهائيًا؟ لا يمكن التراجع.`)) return;
    setBusy(`clear:${entity}`);
    try {
      const { data } = await api.post<{ deleted: number }>(`/data/clear/${entity}`);
      toast.success(`تم مسح ${label} (${data.deleted} سجل)`);
      setLastResult(null);
      loadStats();
      loadImports();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleClearAll = async () => {
    if (confirmText.trim() !== "امسح") {
      toast.error('اكتب "امسح" في الخانة أولاً للتأكيد');
      return;
    }
    setBusy("clear-all");
    try {
      const { data } = await api.post<{ deleted: Record<string, number> }>("/data/clear-all");
      const total = Object.values(data.deleted).reduce((a, b) => a + b, 0);
      toast.success(`تم مسح كل البيانات (${total} سجل) — المستخدمون محفوظون`);
      setConfirmText("");
      setLastResult(null);
      loadStats();
      loadImports();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteImport = async (row: ImportLogRow) => {
    setDeletingId(row.id);
    try {
      const { data } = await api.delete<{ deleted: number; cascadeDeleted: number }>(
        `/data/imports/${row.id}`
      );
      if (data.cascadeDeleted > 0) {
        toast.success(
          `تم حذف ${data.deleted} سجل من «${row.sheetName}» + ${data.cascadeDeleted.toLocaleString(
            "ar-EG"
          )} سجل مرتبط تم مسحه معها`,
          { duration: 6000 }
        );
      } else {
        toast.success(`تم حذف ${data.deleted} سجل أضافها شيت «${row.sheetName}»`);
      }
      setConfirmDelete(null);
      setLastResult(null);
      loadStats();
      loadImports();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setDeletingId(null);
    }
  };

  const entityLabel = (entity: string) => ENTITY_CARDS.find((c) => c.entity === entity)?.title ?? entity;

  const statCards = [
    { label: "المشاريع", value: stats?.projects ?? null, icon: FolderKanban },
    { label: "المعدات", value: stats?.equipment ?? null, icon: HardHat },
    { label: "السجل اليومي", value: stats?.dailyLogs ?? null, icon: CalendarDays },
    { label: "أوامر الشغل", value: stats?.maintenance ?? null, icon: ClipboardList },
    { label: "مواعيد الأصناف", value: stats?.partSchedules ?? null, icon: Droplets },
    { label: "المستخدمون", value: stats?.users ?? null, icon: Users },
  ];

  return (
    <div className="space-y-5">
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls,.xlsm,.csv"
        multiple
        className="hidden"
        onChange={handleFile}
      />

      <div>
        <h1 className="text-lg font-bold text-slate-800">إدارة البيانات</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          استيراد وتصدير ملفات Excel (xlsx / xls / xlsm) و CSV لكل الجداول + مسح البيانات — تقدر تختار أكتر من ملف مرة
          واحدة ولو الملف فيه شيتات متعددة بتختار الشيت قبل الاستيراد — صلاحية ROOT فقط
        </p>
        <div className="flex items-center gap-2 mt-2">
          <button
            onClick={handleExportSqlite}
            disabled={busy === "export-sqlite" || busy !== null}
            className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 px-3 py-2 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            {busy === "export-sqlite" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Database size={14} />
            )}
            تصدير إلى SQLite
          </button>
          <button
            onClick={handleExportAllProjects}
            disabled={busy === "export-all-projects" || busy !== null}
            className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 px-3 py-2 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            {busy === "export-all-projects" ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            تصدير كل المشاريع (XLSM)
          </button>
          <button
            onClick={() => { pendingEntity.current = "dailylogs"; fileRef.current?.click(); }}
            className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-primary-300 px-3 py-2 bg-primary-50 text-primary-700 hover:bg-primary-100 transition-colors"
          >
            <Upload size={14} /> استيراد السجل اليومي (DAY)
          </button>
          <button
            onClick={() => { pendingEntity.current = "maintenance"; fileRef.current?.click(); }}
            className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-primary-300 px-3 py-2 bg-primary-50 text-primary-700 hover:bg-primary-100 transition-colors"
          >
            <Upload size={14} /> استيراد أوامر الشغل (WORK)
          </button>
          {sqliteExportErrors && sqliteExportErrors.done && sqliteExportErrors.errorCount > 0 && (
            <div className="rounded-lg bg-red-50 border border-red-200 p-2 text-xs text-red-700 flex items-center gap-2">
              <AlertTriangle size={13} />
              <span>تعذر تصدير {sqliteExportErrors.errorCount} صف/سطر — راجع سجل الأخطاء في المتصفح</span>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {statCards.map((c) => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm">
            <c.icon size={16} className="text-primary-600 mb-1" />
            <div className="text-xl font-extrabold text-slate-800 leading-tight">
              {c.value == null ? "—" : c.value}
            </div>
            <div className="text-[11px] font-semibold text-slate-500">{c.label}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {ENTITY_CARDS.map((card) => (
          <div key={card.entity} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-primary-50 text-primary-700 flex items-center justify-center shrink-0">
                  <card.icon size={18} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-slate-800 text-sm">{card.title}</h3>
                  <p className="text-[11px] text-slate-500 leading-relaxed mt-0.5">{card.desc}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {card.entity === "dailylogs" && (
                  <select
                    value={dailyExportProjectId}
                    onChange={(e) => setDailyExportProjectId(e.target.value ? Number(e.target.value) : "")}
                    className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-semibold text-slate-700 max-w-[160px]"
                    title="المشروع المصدَّر"
                  >
                    <option value="">اختر المشروع…</option>
                    {availableProjects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                )}
                <button
                  onClick={() =>
                    card.entity === "dailylogs"
                      ? handleExportActiveDaily()
                      : handleExport(card.entity)
                  }
                  disabled={busy !== null}
                  className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 px-3 py-2 hover:bg-slate-50 transition-colors disabled:opacity-50"
                >
                  {busy === `export:${card.entity}` ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  تصدير
                </button>
                {card.syncManagers ? (
                  <button
                    onClick={handleSyncProjects}
                    disabled={busy !== null}
                    title="تحديث فوري للمشاريع وقطاعاتها من نظام المدرين (المزامنة التلقائية كل ساعة)"
                    className="flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-primary-600 text-white px-3 py-2 hover:bg-primary-700 transition-colors disabled:opacity-50"
                  >
                    {busy === "sync-projects" ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    تحديث من المدرين
                  </button>
                ) : null}
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100">
              <p className="text-[10px] text-slate-400 font-mono leading-relaxed" dir="ltr">
                {card.columns}
              </p>
            </div>
            <div className="mt-2">
              <button
                onClick={() => handleClear(card.entity, card.title)}
                disabled={busy !== null}
                className="flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg px-2 py-1 transition-colors disabled:opacity-50"
              >
                <Trash2 size={12} /> مسح بيانات {card.title}
              </button>
            </div>
          </div>
        ))}

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                <Users size={18} />
              </div>
              <div>
                <h3 className="font-bold text-slate-800 text-sm">المستخدمون</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  تصدير فقط — المستخدمون لا يُمسحون ولا يُستوردون من Excel
                </p>
              </div>
            </div>
            <button
              onClick={() => handleExport("users")}
              disabled={busy !== null}
              className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 px-3 py-2 hover:bg-slate-50 transition-colors disabled:opacity-50"
            >
              {busy === "export:users" ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              تصدير
            </button>
          </div>
        </div>
      </div>

      {lastResult && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <h3 className="font-bold text-slate-800 text-sm mb-2 flex items-center gap-2">
            <Database size={15} className="text-primary-600" />
            آخر استيراد: {ENTITY_CARDS.find((c) => c.entity === lastResult.entity)?.title ?? lastResult.entity}
          </h3>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full bg-emerald-100 text-emerald-700 font-bold px-3 py-1">
              جديد: {lastResult.result.created}
            </span>
            <span className="rounded-full bg-sky-100 text-sky-700 font-bold px-3 py-1">
              تحديث: {lastResult.result.updated}
            </span>
            <span className="rounded-full bg-amber-100 text-amber-700 font-bold px-3 py-1">
              تخطي: {lastResult.result.skipped}
            </span>
          </div>
          {lastResult.result.errors.length > 0 && (
            <div className="mt-3 rounded-lg bg-red-50 border border-red-200 p-3 space-y-1">
              <p className="text-xs font-bold text-red-700 flex items-center gap-1.5">
                <AlertTriangle size={13} /> أخطاء (أول {lastResult.result.errors.length}):
              </p>
              {lastResult.result.errors.map((e, i) => (
                <p key={i} className="text-[11px] text-red-700">
                  سطر {e.row}: {e.message}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
          <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
            <Database size={15} className="text-primary-600" />
            سجل الشيتات المستوردة
          </h3>
          <button
            onClick={loadImports}
            disabled={busy !== null || deletingId != null}
            className="flex items-center gap-1.5 text-xs font-semibold rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={13} /> تحديث
          </button>
        </div>
        <p className="text-[11px] text-slate-500 mb-3">
          كل شيت استوردته من Excel بيبان هنا مع عدد السجلات اللي أضافها — زر الحذف بيمسح كل البيانات اللي الشيت
          ده أضافها نهائيًا، ولو المعدة أو المشروع عليها سجلات مرتبطة (سجل يومي، أوامر شغل، أعطال، إلخ) بتتمسح
          معها. لا يمكن التراجع.
        </p>

        {importsError ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2">
            <p className="text-[11px] text-amber-700 leading-relaxed">{importsError}</p>
          </div>
        ) : imports.length === 0 ? (
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-4 text-center">
            <p className="text-xs text-slate-500">لسه مفيش شيتات مستوردة — أول استيراد من الأعلى هيسجّل هنا</p>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-xs min-w-[640px]">
              <thead>
                <tr className="text-slate-500 border-b border-slate-200">
                  <th className="text-right font-semibold px-2 py-1.5">الشيت</th>
                  <th className="text-right font-semibold px-2 py-1.5">الجدول</th>
                  <th className="text-right font-semibold px-2 py-1.5">الملف</th>
                  <th className="text-right font-semibold px-2 py-1.5">التاريخ</th>
                  <th className="text-right font-semibold px-2 py-1.5">جديد</th>
                  <th className="text-right font-semibold px-2 py-1.5">تحديث</th>
                  <th className="text-right font-semibold px-2 py-1.5">تخطي</th>
                  <th className="text-right font-semibold px-2 py-1.5"></th>
                </tr>
              </thead>
              <tbody>
                {imports.map((row, idx) => (
                  <tr
                    key={row.id}
                    className={cn(
                      "border-b border-slate-100 last:border-0",
                      idx === 0 && "bg-primary-50/40"
                    )}
                  >
                    <td className="px-2 py-2 font-semibold text-slate-800">
                      {row.sheetName}
                      {idx === 0 && (
                        <span className="mr-1.5 text-[10px] font-bold text-primary-700 bg-primary-100 rounded-full px-1.5 py-0.5">
                          الأحدث
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-slate-600">{entityLabel(row.entity)}</td>
                    <td className="px-2 py-2 text-slate-500 max-w-[160px] truncate" dir="ltr" title={row.fileName}>
                      {row.fileName}
                    </td>
                    <td className="px-2 py-2 text-slate-500 whitespace-nowrap">
                      {row.createdAt ? new Date(row.createdAt).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) : "—"}
                    </td>
                    <td className="px-2 py-2">
                      <span className="rounded-full bg-emerald-100 text-emerald-700 font-bold px-2 py-0.5">{row.created}</span>
                    </td>
                    <td className="px-2 py-2">
                      <span className="rounded-full bg-sky-100 text-sky-700 font-bold px-2 py-0.5">{row.updated}</span>
                    </td>
                    <td className="px-2 py-2">
                      <span className="rounded-full bg-amber-100 text-amber-700 font-bold px-2 py-0.5">{row.skipped}</span>
                    </td>
                    <td className="px-2 py-2 text-left">
                      <button
                        onClick={() => setConfirmDelete(row)}
                        disabled={busy !== null || deletingId != null}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 rounded-lg px-2 py-1 transition-colors disabled:opacity-50"
                      >
                        <Trash2 size={12} /> حذف بيانات الشيت
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-red-200 rounded-xl p-4 shadow-sm">
        <h3 className="font-bold text-red-700 text-sm mb-1 flex items-center gap-2">
          <AlertTriangle size={15} /> منطقة الخطر — مسح كل البيانات
        </h3>
        <p className="text-[11px] text-slate-500 mb-3">
          يمسح المشاريع والمعدات والسجل اليومي وأوامر الشغل والمواعيد والأعطال وسجل التدقيق —{" "}
          <b className="text-slate-700">المستخدمين محفوظون</b>. لا يمكن التراجع.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          <input
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder='اكتب "امسح" للتأكيد'
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white w-48 focus:outline-none focus:ring-2 focus:ring-red-400"
          />
          <button
            onClick={handleClearAll}
            disabled={busy !== null || confirmText.trim() !== "امسح"}
            className={cn(
              "flex items-center gap-1.5 text-xs font-bold rounded-lg px-4 py-2 transition-colors",
              confirmText.trim() === "امسح"
                ? "bg-red-600 text-white hover:bg-red-700"
                : "bg-red-100 text-red-400 cursor-not-allowed"
            )}
          >
            {busy === "clear-all" ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            امسح كل البيانات
          </button>
        </div>
      </div>

      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setConfirmDelete(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-md p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-bold text-sm text-red-700 flex items-center gap-2">
              <Trash2 size={15} /> حذف بيانات شيت «{confirmDelete.sheetName}»
            </h3>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              هيمسح استيراد الشيت ده من الملف <b dir="ltr" className="font-mono">{confirmDelete.fileName}</b> يوم{" "}
              {new Date(confirmDelete.createdAt).toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" })}:
            </p>
            <ul className="text-[11px] text-slate-600 leading-relaxed list-disc pr-4 space-y-1">
              <li>
                <b className="text-emerald-700">{confirmDelete.created}</b> سجل جديد ({entityLabel(confirmDelete.entity)})
                هيتمسح نهائيًا
              </li>
              {confirmDelete.entity === "equipments" ? (
                <li className="text-red-700 font-semibold">
                  المعدات هتتمسح معاها كل السجلات المرتبطة: السجل اليومي، أوامر الشغل، الأعطال، أوامر الإصلاح،
                  مواعيد الزيوت والأصناف
                </li>
              ) : confirmDelete.entity === "projects" ? (
                <li className="text-red-700 font-semibold">
                  المشاريع هتتمسح معاها القطاعات التابعة لها — والمعدات المرتبطة هتفضل موجودة بس من غير مشروع
                </li>
              ) : confirmDelete.entity === "maintenance" ? (
                <li className="text-red-700 font-semibold">
                  أوامر الشغل هتتمسح معاها الأصناف المرتبطة بكل أمر
                </li>
              ) : null}
              <li>
                السجلات الـ <b className="text-sky-700">{confirmDelete.updated}</b> اللي اتحدّثت بترتيبات تانية
                مش هتتغير
              </li>
            </ul>
            <p className="text-[11px] font-bold text-red-700">لا يمكن التراجع.</p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setConfirmDelete(null)}
                className="text-xs font-semibold rounded-lg border border-slate-300 px-3 py-2 hover:bg-slate-50 transition-colors"
              >
                إلغاء
              </button>
              <button
                onClick={() => handleDeleteImport(confirmDelete)}
                disabled={deletingId != null}
                className="flex items-center gap-1.5 text-xs font-bold rounded-lg bg-red-600 text-white px-4 py-2 hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {deletingId === confirmDelete.id ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Trash2 size={14} />
                )}
                احذف بيانات الشيت
              </button>
            </div>
          </div>
        </div>
      )}

      {sheetDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setSheetDialog(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-md p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-bold text-sm text-slate-800 flex items-center gap-2">
              <Upload size={15} className="text-primary-600" />
              اختر الشيت للاستيراد
              {sheetDialog.entries.length > 1 && (
                <span className="text-primary-700">({sheetDialog.entries.length} ملفات)</span>
              )}
            </h3>
            <div className={cn("space-y-3", sheetDialog.entries.length > 1 && "max-h-80 overflow-y-auto pl-1")}>
              {sheetDialog.entries.map((en, i) => (
                <div key={`${en.file.name}-${i}`} className="space-y-1.5">
                  <p className="text-[11px] text-slate-500 truncate" dir="ltr">
                    {sheetDialog.entries.length > 1 ? `${i + 1}. ` : ""}
                    {en.file.name}
                  </p>
                  <select
                    value={en.chosen}
                    onChange={(e) =>
                      setSheetDialog({
                        ...sheetDialog,
                        entries: sheetDialog.entries.map((x, xi) =>
                          xi === i ? { ...x, chosen: e.target.value } : x
                        ),
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-400"
                  >
                    {en.sheets.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {sheetDialog.entity === "dailylogs" && <DailyLogPreviewBox entry={en} />}
                </div>
              ))}
            </div>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              الشيت المناسب للجدول ده متحدد تلقائيًا لكل ملف — لو عايز شيت تاني (مثلاً Sheet2 للسجل التاريخي القديم)
              غيّره من القائمة. الملفات بتُستورد بالتتابع وفشل ملف لا يوقف الباقي.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setSheetDialog(null)}
                className="text-xs font-semibold rounded-lg border border-slate-300 px-3 py-2 hover:bg-slate-50 transition-colors"
              >
                إلغاء
              </button>
              <button
                onClick={() => {
                  const d = sheetDialog;
                  setSheetDialog(null);
                  void runImports(d.entity, [
                    ...d.entries.map((en) => ({ file: en.file, sheet: en.chosen })),
                    ...d.unparsed.map((file) => ({ file })),
                  ]);
                }}
                disabled={busy !== null}
                className="flex items-center gap-1.5 text-xs font-bold rounded-lg bg-primary-600 text-white px-4 py-2 hover:bg-primary-700 transition-colors disabled:opacity-50"
              >
                {busy === `import:${sheetDialog.entity}` ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Upload size={14} />
                )}
                {sheetDialog.entries.length + sheetDialog.unparsed.length > 1
                  ? `استيراد الكل (${sheetDialog.entries.length + sheetDialog.unparsed.length})`
                  : "استيراد"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
