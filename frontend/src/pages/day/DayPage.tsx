import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { Save, Loader2, Plus, Search, CalendarOff, X, CheckCircle2 } from "lucide-react";
import { cn, todayLocal, toNumberOrNull, formatDate, CONDITION_LABELS, TRACKING_MODE_LABELS, trackingModeAppliesHours } from "@/lib/utils";
import { getApiError, getApiFieldErrors, isOfflineError } from "@/lib/api";
import { isQueued } from "@/lib/offline/queue";
import { lookupEquipment, createEquipment, getLastMeter, type LastMeter } from "@/services/equipments";
import { saveDailyLog, listDailyLogs, listAllDailyLogs, productivityTypes } from "@/services/dailylogs";
import { projectOptions } from "@/services/projects";
import type { DailyLog, Equipment, Project, TrackingMode } from "@/types";
import { useProjectForm } from "@/hooks/useProjectForm";

const inputCls =
  "w-full rounded-lg border border-[#dbe2ec] px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus-[#1668b3] focus:border-[#1668b3]";
const labelCls = "block text-[11px] font-semibold text-[#5c6b7d] mb-1";

interface FormState {
  id: number | null;
  equipmentId: number | null;
  date: string;
  code: string;
  equipmentName: string;
  projectId: number | null;
  projectCode: string | null;
  sectorId: number | null;
  projectName: string;
  attestation: string | null;
  sectorName: string;
  trackingMode: TrackingMode;
  endMeter: string;
  operatingHours: string;
  diesel: string;
  productivityType: string;
  productivityCount: string;
  condition: "GOOD" | "BROKEN" | "STOPPED" | "";
  notes: string;
}

const emptyForm: FormState = {
  id: null,
  equipmentId: null,
  date: "",
  code: "",
  equipmentName: "",
  projectId: null,
  projectCode: null,
  sectorId: null,
  projectName: "",
  attestation: null,
  sectorName: "",
  trackingMode: "BOTH",
  endMeter: "",
  operatingHours: "",
  diesel: "",
  productivityType: "",
  productivityCount: "",
  condition: "",
  notes: "",
};

/** اليوم السابق لتاريخ الاختيار بالتوقيت المحلي — لجلب آخر سجل متسجل قبل هذا اليوم */
function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const prev = new Date(y, m - 1, d - 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}-${String(prev.getDate()).padStart(2, "0")}`;
}

export default function DayPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isStale } = useProjectForm();
  const [date, setDate] = useState(todayLocal());
  const [form, setForm] = useState<FormState>(emptyForm);
  const [suggestions, setSuggestions] = useState<Equipment[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [records, setRecords] = useState<DailyLog[]>([]);
  const [recordedToday, setRecordedToday] = useState<Set<number>>(new Set());
  const [recordsDate, setRecordsDate] = useState<string | null>(null);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [projects, setProjects] = useState<Pick<Project, "id" | "code" | "name">[]>([]);
  const [projectFilter, setProjectFilter] = useState("");
  // sectorFilter removed — no longer used in redesigned UI
  const sectorFilter = "";
  const [showCreate, setShowCreate] = useState(false);
  const [newEqName, setNewEqName] = useState("");
  const [newEqProject, setNewEqProject] = useState("");
  const [creatingEq, setCreatingEq] = useState(false);
  const [baseline, setBaseline] = useState<LastMeter | null>(null);
  const [baselineLoading, setBaselineLoading] = useState(false);
  const [typeOptions, setTypeOptions] = useState<string[]>([]);
  const [lastCondition, setLastCondition] = useState<{ value: NonNullable<DailyLog["condition"]>; date: string } | null>(null);
  const [stopOpen, setStopOpen] = useState(false);
  const [stopNote, setStopNote] = useState("");
  const [stopping, setStopping] = useState(false);

  const setField = (key: keyof FormState, value: string | number | null) =>
    setForm((f) => ({ ...f, [key]: value }));

  // اليوم المختار بيكون لسه ما اتسجلش فيه — النافع للسراجي هو آخر يوم مسجّل قبله
  const loadRecords = useCallback(async () => {
    setRecordsLoading(true);
    const projectId = projectFilter ? Number(projectFilter) : undefined;
    // القطاع يُطبق فقط ضمن مشروع مختار —否则 يجلب معدات القطاع من كل المشاريع
    const sectorId = (projectFilter && sectorFilter) ? Number(sectorFilter) : undefined;
    try {
      const [probe, today] = await Promise.all([
        listDailyLogs({ dateTo: dayBefore(date), projectId, sectorId, pageSize: 1 }),
        listAllDailyLogs({ dateFrom: date, dateTo: date, projectId, sectorId }),
      ]);
      setRecordedToday(new Set(today.data.map((r) => r.equipmentId)));
      const prevDay = probe.data[0]?.date.slice(0, 10) ?? null;
      setRecordsDate(prevDay);
      if (!prevDay) {
        setRecords([]);
        return;
      }
      const res = await listAllDailyLogs({ dateFrom: prevDay, dateTo: prevDay, projectId, sectorId });
      setRecords(res.data);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setRecordsLoading(false);
    }
  }, [date, projectFilter, sectorFilter]);

  // sectors state removed — no longer used in redesigned UI

  // Re-resolve project context once Projects finish loading.
  useEffect(() => {
    if (!form.equipmentId || form.projectName) return;
    if (!form.projectId) return;
    const resolved = projects.find((p) => p.id === form.projectId);
    if (resolved) {
      setForm((f) => ({
        ...f,
        projectCode: f.projectCode ?? resolved.code ?? null,
        projectName: resolved.name,
      }));
    }
  }, [projects]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  /** معدات اليوم اللي قبله اللي لسه ما اتسجلتش النهارده — دي اللي بتفضل في الجدول وبيعملها التنبيه */
  const pending = useMemo(
    () => records.filter((r) => !recordedToday.has(r.equipmentId)),
    [records, recordedToday]
  );

  const prevDayLabel = recordsDate ? formatDate(recordsDate) : "—";

  useEffect(() => {
    projectOptions()
      .then(setProjects)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const edit = (location.state as { edit?: DailyLog } | null)?.edit;
    if (edit) {
      editRecord(edit);
      navigate(location.pathname, { replace: true, state: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!form.equipmentId || !trackingModeAppliesHours(form.trackingMode)) {
      setBaseline(null);
      setBaselineLoading(false);
      return;
    }
    setBaselineLoading(true);
    getLastMeter(form.equipmentId, date)
      .then((b) => {
        if (cancelled) return;
        setBaseline(b);
        if (!form.id) {
          setForm((f) =>
            f.equipmentId === form.equipmentId
              ? { ...f, endMeter: b ? String(b.meter) : "" }
              : f
          );
        }
      })
      .catch(() => {
        if (!cancelled) setBaseline(null);
      })
      .finally(() => {
        if (!cancelled) setBaselineLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [form.equipmentId, form.trackingMode, date, form.id]);

  useEffect(() => {
    productivityTypes()
      .then(setTypeOptions)
      .catch(() => {});
  }, []);

  /** الصلاحية من آخر سجل سابق لنفس المعدة — تُملأ تلقائيًا عند إنشاء سجل جديد */
  useEffect(() => {
    if (!form.equipmentId) {
      setLastCondition(null);
      return;
    }
    let cancelled = false;
    listDailyLogs({ equipmentId: form.equipmentId, dateTo: dayBefore(date), pageSize: 1 })
      .then((res) => {
        if (cancelled) return;
        const last = res.data[0];
        setLastCondition(last?.condition ? { value: last.condition, date: last.date.slice(0, 10) } : null);
        if (!form.id) {
          setForm((f) =>
            f.equipmentId === form.equipmentId ? { ...f, condition: last?.condition ?? "" } : f
          );
        }
      })
      .catch(() => {
        if (!cancelled) setLastCondition(null);
      });
    return () => {
      cancelled = true;
    };
  }, [form.equipmentId, form.id, date]);

  useEffect(() => {
    const code = form.code.trim();
    if (!form.id && form.equipmentId === null && code.length >= 2) {
      setLookupLoading(true);
      const timer = setTimeout(async () => {
        try {
          const results = await lookupEquipment(code);
          setSuggestions(results);
          setShowSuggestions(true);
          setShowCreate(results.length === 0);
        } catch {
          setSuggestions([]);
        } finally {
          setLookupLoading(false);
        }
      }, 350);
      return () => clearTimeout(timer);
    }
    setSuggestions([]);
    setShowSuggestions(false);
    if (!form.id) setShowCreate(false);
    return;
  }, [form.code, form.equipmentId, form.id]);

  const selectEquipment = (eq: Equipment) => {
    const resolvedProject =
      eq.project ?? projects.find((p) => p.id === (eq.projectId ?? eq.project?.id ?? null)) ?? null;
    setForm((f) => ({
      ...f,
      equipmentId: eq.id,
      code: eq.code,
      equipmentName: eq.name,
      projectId: eq.projectId ?? resolvedProject?.id ?? null,
      projectCode: eq.project?.code ?? resolvedProject?.code ?? null,
      sectorId: eq.sectorId ?? eq.sector?.id ?? null,
      attestation: eq.attestation ?? f.attestation ?? null,
      projectName: eq.project?.name || resolvedProject?.name || "",
      sectorName: eq.sector?.name || "",
      trackingMode: eq.trackingMode,
    }));
    setSuggestions([]);
    setShowSuggestions(false);
    setShowCreate(false);
    setFieldErrors({});
  };

  const resetForm = () => {
    setForm(emptyForm);
    setFieldErrors({});
    setShowCreate(false);
    setSuggestions([]);
  };

  const onHoursChange = (value: string) => {
    setForm((f) => {
      const next = { ...f, operatingHours: value };
      if (baseline) {
        if (value.trim() === "") {
          next.endMeter = String(baseline.meter);
        } else {
          const h = Number(value);
          if (!Number.isNaN(h)) next.endMeter = String(baseline.meter + h);
        }
      }
      return next;
    });
  };

  const onEndMeterChange = (value: string) => {
    setForm((f) => {
      const next = { ...f, endMeter: value };
      if (baseline && value.trim() !== "") {
        const m = Number(value);
        if (!Number.isNaN(m)) next.operatingHours = String(m - baseline.meter);
      }
      return next;
    });
  };

  const meterNum =
    form.endMeter.trim() === "" || Number.isNaN(Number(form.endMeter))
      ? null
      : Number(form.endMeter);
  const isNegative =
    trackingModeAppliesHours(form.trackingMode) &&
    baseline != null &&
    meterNum != null &&
    meterNum < baseline.meter;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.equipmentId) {
      toast.error("اختر المعدة من القائمة التي تظهر بكتابة الكود");
      return;
    }
    if (isNegative) {
      toast.error("⚠️ ساعات العمل بالسالب — العداد أقل من آخر قراءة مسجلة، لا يمكن الحفظ");
      return;
    }
    if (isStale) {
      toast.error("انتهى سياق النموذج — يرجى إعادة فتح النموذج والمحاولة من جديد");
      return;
    }
    setSaving(true);
    setFieldErrors({});
    const hoursApplicable = trackingModeAppliesHours(form.trackingMode);
    try {
      const res = await saveDailyLog({
        ...(form.id ? { id: form.id } : {}),
        date: form.date || date,
        equipmentId: form.equipmentId,
        endMeter: hoursApplicable ? toNumberOrNull(form.endMeter) : null,
        operatingHours: hoursApplicable ? toNumberOrNull(form.operatingHours) : null,
        diesel: toNumberOrNull(form.diesel),
        productivityType: form.productivityType || null,
        productivityCount: toNumberOrNull(form.productivityCount),
        condition: form.condition || null,
        notes: form.notes || null,
        clientRequestId: crypto.randomUUID(),
        context: {
          projectId: form.projectId,
          projectCode: form.projectCode,
          sectorId: form.sectorId,
          projectName: form.projectName || null,
          sectorName: form.sectorName || null,
          equipmentCode: form.code,
          equipmentName: form.equipmentName,
          contextSource: (form.projectId != null || form.sectorId != null ? "SNAPSHOT" : "UNKNOWN") as "SNAPSHOT" | "UNKNOWN",
          capturedAt: new Date().toISOString(),
          attestation: form.attestation,
        },
      });
      if (isQueued(res)) {
        toast("تم حفظ اليومية على الجهاز — ستُرسل للسيرفر تلقائيًا عند عودة الاتصال", { icon: "📴" });
        resetForm();
        loadRecords();
        return;
      }
      if ("pendingReview" in res && res.pendingReview) {
        toast("تم إرسال السجل للمراجعة — بانتظار اعتماد ROOT/ADMIN", { icon: "⏳" });
        resetForm();
        loadRecords();
        return;
      }
      toast.success(form.id ? "تم تحديث السجل بنجاح" : "تم حفظ السجل الجديد في قاعدة البيانات");
      resetForm();
      loadRecords();
    } catch (err) {
      setFieldErrors(getApiFieldErrors(err));
      toast.error(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const editRecord = (rec: DailyLog) => {
    // Stay on the same day the user is currently viewing — do NOT switch to
    // the record's date. This lets you correct a wrong entry on Day 3 while
    // remaining on Day 3, then save it back to Day 3.
    setForm({
      id: rec.id,
      equipmentId: rec.equipmentId,
      date: rec.date.slice(0, 10), // احتفظ بتاريخ السجل الأصلي بصيغة YYYY-MM-DD
      code: rec.equipment.code,
      equipmentName: rec.equipment.name,
      projectId: rec.projectId ?? null,
      projectCode: rec.projectCode ?? null,
      sectorId: rec.sectorId ?? null,
      projectName: rec.projectName || "",
      sectorName: rec.sectorName || "",
      attestation: null,
      trackingMode: rec.equipment.trackingMode,
      endMeter: rec.endMeter != null ? String(rec.endMeter) : "",
      operatingHours: rec.operatingHours != null ? String(rec.operatingHours) : "",
      diesel: rec.diesel != null ? String(rec.diesel) : "",
      productivityType: rec.productivityType || "",
      productivityCount: rec.productivityCount != null ? String(rec.productivityCount) : "",
      condition: rec.condition || "",
      notes: rec.notes || "",
    });
    setFieldErrors({});
    setShowSuggestions(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** نسخ بيانات معدة من اليوم اللي قبله في فورم اليوم الجديد — بدون id عشان الحفظ يسجّل جديد مش يعدّل */
  const copyRecordToNewDay = (rec: DailyLog) => {
    // A copy is a NEW operation: capture the equipment's CURRENT assignment
    // instead of reusing the old record's historical snapshot.
    setForm({
      id: null,
      equipmentId: rec.equipmentId,
      date: rec.date.slice(0, 10),
      code: rec.equipment.code,
      equipmentName: rec.equipment.name,
      projectId: rec.equipment.project?.id ?? null,
      projectCode: rec.equipment.project?.code ?? null,
      sectorId: rec.equipment.sector?.id ?? null,
      projectName: rec.equipment.project?.name || "",
      sectorName: rec.equipment.sector?.name || "",
      attestation: null,
      trackingMode: rec.equipment.trackingMode,
      endMeter: rec.endMeter != null ? String(rec.endMeter) : "",
      // نسخ من اليوم السابق: تُفRG هذه الحقول لتسجيل جديد (لا تُرحّل من اليوم السابق)
      operatingHours: "",
      diesel: "",
      productivityType: "",
      productivityCount: "",
      condition: rec.condition || "",
      notes: rec.notes || "",
    });
    setFieldErrors({});
    setShowSuggestions(false);
    toast(`تم نسخ بيانات ${rec.equipment.code} — عدّل القراءة الجديدة واحفظها لليوم ${formatDate(date)}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /** «اليوم متوقف» — ينسخ بيانات اليوم السابق بالكامل إلى اليوم الحالي
   * مع تعليم كل المعدات «متوقف» ووضع الملحوظة على كل سجلات اليوم.
   */
  const handleStopDay = async () => {
    const note = stopNote.trim();
    if (!note) {
      toast.error("اكتب الملحوظة أولًا");
      return;
    }
    if (pending.length === 0) {
      toast.error("لا توجد معدات من اليوم السابق لنسخها");
      return;
    }
    setStopping(true);
    const targets = [...pending];
    let ok = 0;
    let queued = 0;
    let review = 0;
    const failures: string[] = [];
    let cursor = 0;

    const worker = async () => {
      while (cursor < targets.length) {
        const rec = targets[cursor++];
        const hasContext = rec.equipment.project?.id != null || rec.equipment.sector?.id != null;
        try {
          const res = await saveDailyLog({
            date,
            equipmentId: rec.equipmentId,
            endMeter: rec.endMeter ?? null,
            // عند "توقف اليوم": لا تُنقل قراءات التشغيل/الديزل/الإنتاجية من اليوم السابق
            operatingHours: null,
            diesel: null,
            productivityType: null,
            productivityCount: null,
            condition: "STOPPED",
            notes: note,
            clientRequestId: crypto.randomUUID(),
            context: {
              projectId: rec.equipment.project?.id ?? null,
              projectCode: rec.equipment.project?.code ?? null,
              sectorId: rec.equipment.sector?.id ?? null,
              projectName: rec.equipment.project?.name || null,
              sectorName: rec.equipment.sector?.name || null,
              equipmentCode: rec.equipment.code,
              equipmentName: rec.equipment.name,
              contextSource: hasContext ? "SNAPSHOT" : "UNKNOWN",
              capturedAt: new Date().toISOString(),
              attestation: null,
            },
          });
          if (isQueued(res)) queued++;
          else if ("pendingReview" in res) review++;
          else ok++;
        } catch (err) {
          failures.push(`${rec.equipment.code}: ${getApiError(err)}`);
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => worker()));
      if (failures.length > 0) {
        toast.error(
          `تم نسخ ${ok + queued + review} معدة، وتعذّر ${failures.length}: ${failures[0]}`
        );
      } else if (review > 0) {
        toast(
          `تم إرسال ${review + ok + queued} سجل إلى مراجعة البيانات — سيُعتمد اليوم كمتوقف بعد موافقة المسؤول`,
          { icon: "⏳" }
        );
      } else {
        toast.success(
          `تم تسجيل اليوم كمتوقف — ${ok} معدة${queued ? ` و${queued} بانتظار المزامنة` : ""}`
        );
      }
      setStopOpen(false);
      setStopNote("");
      loadRecords();
    } finally {
      setStopping(false);
    }
  };

  const handleCreateEquipment = async () => {
    if (!newEqName.trim()) {
      toast.error("اكتب اسم المعدة");
      return;
    }
    setCreatingEq(true);
    try {
      const eq = await createEquipment({
        code: form.code.trim(),
        name: newEqName.trim(),
        projectId: newEqProject ? Number(newEqProject) : null,
      });
      selectEquipment(eq);
      setNewEqName("");
      setNewEqProject("");
      toast.success("تم تسجيل المعدة الجديدة");
    } catch (err) {
      if (isOfflineError(err)) {
        toast.error("لا يوجد اتصال بالسيرفر — تسجيل معدة جديدة يتطلب اتصالًا. يمكنك تسجيل اليوم على معدات موجودة ثم إعادة المحاولة");
      } else {
        toast.error(getApiError(err));
      }
    } finally {
      setCreatingEq(false);
    }
  };

  const err = (key: string) => fieldErrors[key]?.[0];

  const renderPendingItem = (rec: DailyLog, idx: number) => {
    const already = recordedToday.has(rec.equipmentId);
    const action = () => {
      if (already) {
        editRecord(rec);
      } else {
        copyRecordToNewDay(rec);
      }
    };
    return (
      <tr key={rec.id} className="transition-colors hover:bg-[#f7f9fc]">
        <td className="p-2 text-[11px] font-semibold text-[#6b7a8c] border-b-[#f1f4f9]" data-label="م">{idx}</td>
        <td className="p-2 text-[11.5px] font-bold text-[#0d2b4e] border-b-[#f1f4f9]" data-label="كود المعدة">{rec.equipment.code}</td>
        <td className="p-2 text-[11px] text-[#4a5a6d] border-b-[#f1f4f9]" data-label="الصلاحية">
          <span
            className={cn(
              "shrink-0 text-[10px] font-bold rounded-full px-2 py-0.5 border",
              rec.condition === "GOOD"
                ? "border-[#0f7a54] bg-[#0f7a54]/10 text-[#0f7a54]"
                : rec.condition === "BROKEN"
                  ? "border-[#e11d48] bg-[#e11d48]/10 text-[#e11d48]"
                  : "border-[#ca8a04] bg-[#ca8a04]/10 text-[#ca8a04]"
            )}
          >
            {CONDITION_LABELS[rec.condition as "GOOD" | "BROKEN" | "STOPPED"] ?? rec.condition ?? "—"}
          </span>
        </td>
        <td className="p-2 text-right text-[11.5px] text-[#16202b] font-mono tabular-nums border-b-[#f1f4f9]" data-label="عداد الساعات">{rec.endMeter != null ? rec.endMeter.toLocaleString() : "—"}</td>
        <td className="p-2 text-right text-[11.5px] text-[#16202b] font-mono tabular-nums border-b-[#f1f4f9]" data-label="ساعات التشغيل">{rec.operatingHours != null ? rec.operatingHours.toLocaleString() : "—"}</td>
        <td className="p-2 text-[11.5px] text-[#16202b] border-b-[#f1f4f9]" data-label="السائق">{rec.equipment.name}</td>
        <td className="p-2 text-right text-[11.5px] text-[#16202b] font-mono tabular-nums border-b-[#f1f4f9]" data-label="الديزل (لتر)">{rec.diesel != null ? rec.diesel.toLocaleString() : "—"}</td>
        <td className="p-2 text-[11.5px] text-[#16202b] border-b-[#f1f4f9]" data-label="ملاحظات">{rec.notes ?? "—"}</td>
        <td className="p-2 border-b-[#f1f4f9]" data-label="إجراء">
          <button
            type="button"
            onClick={action}
            className="flex items-center justify-center w-full bg-white border border-[#dbe2ec] text-[#43536a] font-semibold text-[11px] rounded-lg px-3 py-1 hover:bg-[#f7f9fc] transition-colors"
          >
            حفظ
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className="hours-page min-h-screen bg-[#f4f6fa] p-2 md:p-4 space-y-3">
      {/* Header */}
      <div className="page-header">
        <h1 className="text-[17px] font-extrabold text-[#0d2b4e]">تسجيل الساعات</h1>
        <p className="text-[11.5px] text-[#6b7a8c] mt-1">سجّل ساعات تشغيل اليوم لكل معدة، والحفظ بينزل البيانات في تاب السجل</p>
      </div>

      <div className="card">
        {/* Toolbar */}
        <div className="toolbar">
          <div className="field">
            <label htmlFor="entryDate">التاريخ</label>
            <input
              id="entryDate"
              type="date"
              value={date}
              max={todayLocal()}
              onChange={(e) => {
                setDate(e.target.value);
                resetForm();
              }}
              dir="ltr"
              className="w-full rounded-lg border border-[#dbe2ec] px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus-[#1668b3] focus:border-[#1668b3]"
            />
          </div>
          <div className="field">
            <label htmlFor="entryProject">الموقع</label>
            <select
              id="entryProject"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="w-full rounded-lg border border-[#dbe2ec] px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus-[#1668b3] focus:border-[#1668b3]"
            >
              <option value="">كل المشاريع</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="entrySearch">بحث</label>
            <input
              id="entrySearch"
              value={form.code}
              onChange={(e) => setField("code", e.target.value)}
              placeholder="كود المعدة أو اسم السائق"
              dir="ltr"
              className="w-full rounded-lg border border-[#dbe2ec] px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus-[#1668b3] focus:border-[#1668b3]"
            />
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !form.equipmentId}
            className="flex items-center justify-center gap-2 bg-[#1668b3] text-white font-semibold text-[11px] rounded-lg px-4 py-2 shadow-[0_4px_10px_rgba(22,104,179,.28)] hover:bg-[#155ea0] disabled:opacity-60 transition-colors"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : null} حفظ البيانات
          </button>
        </div>

        {/* Summary bar */}
        {!recordsLoading && (
          <div className="summary-bar">
            <span className="text-[11px] text-[#6b7a8c]">
              معدة لم تُسجّل بعد: <b className="text-[#0d2b4e]">{pending.length}</b>
            </span>
            <span className="text-[11px] text-[#6b7a8c]">
              آخر قراءة مسجلة: <b className="text-[#0d2b4e]">{prevDayLabel}</b>
            </span>
            <span className="text-[11px] text-[#6b7a8c]">
              مسجّل اليوم: <b className="text-emerald-700">{records.length - pending.length}</b> من {records.length}
            </span>
          </div>
        )}

        {/* Entry Form */}
        <div className="entry-form">
          <h3 className="form-title">تسجيل معدة</h3>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="relative">
                <label className={labelCls}>
                  كود المعدة <span className="text-[#e11d48]">*</span>
                </label>
                <div className="relative">
                  <input
                    value={form.code}
                    onChange={(e) => setField("code", e.target.value)}
                    onFocus={() => suggestions.length > 0 && setShowSuggestions(true)}
                    dir="ltr"
                    placeholder="اكتب الكود أو اسم المعدة..."
                    className={cn(inputCls, "pr-10", err("equipmentId") && "border-[#e11d48]")}
                  />
                  <Search
                    size={14}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6b7a8c]"
                  />
                  {lookupLoading && (
                    <Loader2
                      size={14}
                      className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-[#1668b3]"
                    />
                  )}
                </div>

                {form.equipmentId && (
                  <p className="text-[11px] text-[#6b7a8c] mt-1">
                    وضع التتبع: <b className="text-[#0d2b4e]">{TRACKING_MODE_LABELS[form.trackingMode]}</b>
                  </p>
                )}

                {showSuggestions && suggestions.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full bg-white border border-[#e4e9f1] rounded-lg shadow-lg max-h-60 overflow-auto">
                    {suggestions.map((eq) => (
                      <button
                        type="button"
                        key={eq.id}
                        onClick={() => selectEquipment(eq)}
                        className="w-full text-right px-3 py-2.5 hover:bg-[#eff6ff] border-b border-[#f1f4f9] last:border-0 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#0d2b4e] text-sm">{eq.name}</span>
                          <span dir="ltr" className="font-mono text-xs text-[#1668b3] bg-[#eff6ff] rounded px-1.5 py-0.5">
                            {eq.code}
                          </span>
                        </div>
                        <div className="text-xs text-[#6b7a8c] mt-0.5">
                          {eq.project?.name || "بدون مشروع"}
                          {eq.sector ? ` — ${eq.sector.name}` : ""}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {showCreate && !form.equipmentId && form.code.trim().length >= 2 && (
                  <div className="mt-2 bg-[#fdf6f1] border border-[#fde6d4] rounded-lg p-3 space-y-2">
                    <div className="text-[13px] font-semibold text-[#9a3412]">المعدة غير مسجلة — تسجيلها الآن؟</div>
                    <input
                      value={newEqName}
                      onChange={(e) => setNewEqName(e.target.value)}
                      placeholder="اسم المعدة"
                      className={inputCls}
                    />
                    <select
                      value={newEqProject}
                      onChange={(e) => setNewEqProject(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">بدون مشروع (يُحدد لاحقًا)</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleCreateEquipment}
                      disabled={creatingEq}
                      className="w-full flex items-center justify-center gap-1.5 bg-[#1668b3] hover:bg-[#155ea0] disabled:opacity-60 text-white font-semibold text-[13px] rounded-lg py-2 transition-colors"
                    >
                      {creatingEq ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                      تسجيل المعدة
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className={labelCls}>المشروع</label>
                <input
                  value={form.projectName}
                  readOnly
                  placeholder="يُملأ تلقائيًا"
                  className={cn(inputCls, "bg-[#f7f9fc] text-[#6b7a8c]")}
                />
              </div>

              <div>
                <label className={labelCls}>القطاع</label>
                <input
                  value={form.sectorName}
                  readOnly
                  placeholder="يُملأ تلقائيًا"
                  className={cn(inputCls, "bg-[#f7f9fc] text-[#6b7a8c]")}
                />
              </div>

              <div>
                <label className={labelCls}>الصلاحية</label>
                <select
                  value={form.condition}
                  onChange={(e) => setField("condition", e.target.value as FormState["condition"])}
                  className={inputCls}
                >
                  <option value="">— اختر —</option>
                  <option value="GOOD">صالح</option>
                  <option value="BROKEN">عاطل</option>
                  <option value="STOPPED">متوقف</option>
                </select>
                {!form.id && lastCondition && (
                  <p className="text-[11px] text-[#6b7a8c] mt-1">
                    مُلءة تلقائيًا من آخر سجل بتاريخ <bdi dir="ltr" className="font-mono">{lastCondition.date}</bdi>
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {trackingModeAppliesHours(form.trackingMode) ? (
                <>
                  <div>
                    <label className={labelCls}>نهاية العداد</label>
                    <input
                      type="number"
                      step="any"
                      dir="ltr"
                      value={form.endMeter}
                      onChange={(e) => onEndMeterChange(e.target.value)}
                      placeholder="0"
                      className={cn(
                        inputCls,
                        (err("endMeter") || isNegative) && "border-[#e11d48] focus:ring-[#e11d48] focus:border-[#e11d48]"
                      )}
                    />
                    {err("endMeter") && <p className="text-xs text-[#e11d48] mt-1">{err("endMeter")}</p>}
                    {!err("endMeter") && baseline && (
                      <p className="text-[11px] text-[#6b7a8c] mt-1">
                        {baselineLoading ? (
                          "جاري جلب العداد السابق..."
                        ) : (
                          <>
                            العداد السابق: <bdi className="font-semibold">{baseline.meter}</bdi> بتاريخ{" "}
                            <bdi dir="ltr" className="font-mono">{baseline.date}</bdi>
                          </>
                        )}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>ساعات التشغيل</label>
                    <input
                      type="number"
                      step="any"
                      dir="ltr"
                      value={form.operatingHours}
                      onChange={(e) => onHoursChange(e.target.value)}
                      placeholder="0"
                      className={cn(
                        inputCls,
                        (err("operatingHours") || isNegative) && "border-[#e11d48] focus:ring-[#e11d48] focus:border-[#e11d48]"
                      )}
                    />
                    {err("operatingHours") && <p className="text-xs text-[#e11d48] mt-1">{err("operatingHours")}</p>}
                  </div>
                </>
              ) : (
                <div className="md:col-span-3 rounded-lg border border-[#bae6fd] bg-[#eff6ff] px-4 py-2.5 text-[13px] text-[#0d2b4e]">
                  هذه المعدة تتبع الكيلومترات فقط — لا تُدخل عدادات الساعات هنا. قراءات الكيلومترات تُسجَّل من أوامر الصيانة.
                </div>
              )}
              <div>
                <label className={labelCls}>الديزل (لتر)</label>
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={form.diesel}
                  onChange={(e) => setField("diesel", e.target.value)}
                  placeholder="0"
                  className={cn(inputCls, err("diesel") && "border-[#e11d48]")}
                />
                {err("diesel") && <p className="text-xs text-[#e11d48] mt-1">{err("diesel")}</p>}
              </div>
            </div>

            {isNegative && (
              <div className="bg-[#fef2f2] border border-[#fecaca] rounded-lg px-4 py-2.5 flex items-start gap-2">
                <span className="text-[#e11d48] text-sm font-bold shrink-0">⚠️ تنبيه</span>
                <span className="text-[#e11d48] text-[13px]">
                  العداد المُدخل <bdi className="font-mono">{meterNum}</bdi> أقل من آخر قراءة مسجلة{" "}
                  <bdi className="font-mono">{baseline?.meter}</bdi> — ساعات العمل بالسالب (
                  <bdi className="font-mono">{form.operatingHours}</bdi>) ولا يمكن الحفظ.
                  {baseline && (
                    <>
                      {" "}أدخل عدادًا لا يقل عن{" "}
                      <bdi className="font-mono font-bold">{baseline.meter}</bdi>
                    </>
                  )}
                </span>
              </div>
            )}

            {!isNegative && form.equipmentId && !baseline && !baselineLoading && (
              <div className="bg-[#f7f9fc] border border-[#e4e9f1] rounded-lg px-4 py-2 text-[13px] text-[#6b7a8c]">
                لا يوجد عداد سابق مسجل لهذه المعدة قبل هذا التاريخ — أدخل العداد يدويًا.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className={labelCls}>نوع الإنتاجية</label>
                <input
                  value={form.productivityType}
                  onChange={(e) => setField("productivityType", e.target.value)}
                  list="productivity-type-options"
                  placeholder="مثال: رحلات / م3 / طن أسفلت"
                  className={cn(inputCls, err("productivityType") && "border-[#e11d48]")}
                />
                <datalist id="productivity-type-options">
                  {typeOptions.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
                {err("productivityType") && <p className="text-xs text-[#e11d48] mt-1">{err("productivityType")}</p>}
              </div>
              <div>
                <label className={labelCls}>عدد الإنتاجية</label>
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={form.productivityCount}
                  onChange={(e) => setField("productivityCount", e.target.value)}
                  placeholder="0"
                  className={cn(inputCls, err("productivityCount") && "border-[#e11d48]")}
                />
                {err("productivityCount") && <p className="text-xs text-[#e11d48] mt-1">{err("productivityCount")}</p>}
              </div>
              <div>
                <label className={labelCls}>ملاحظات</label>
                <input
                  value={form.notes}
                  onChange={(e) => setField("notes", e.target.value)}
                  placeholder="أي ملاحظات..."
                  className={inputCls}
                />
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-2 bg-[#1668b3] text-white font-semibold text-sm rounded-lg px-6 py-2.5 shadow-[0_4px_10px_rgba(22,104,179,.28)] hover:bg-[#155ea0] disabled:opacity-60 transition-colors"
              >
                {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                {form.id ? "تحديث السجل" : "حفظ في قاعدة البيانات"}
              </button>
              {form.id && (
                <span className="text-[11px] text-[#6b7a8c]">
                  تعديل السجل رقم <bdi className="font-mono">#{form.id}</bdi>
                </span>
              )}
            </div>
          </form>
        </div>

        {/* Pending Table */}
        <div className="mt-4">
          <div className="table-wrap">
            <table className="entry-table w-full border-collapse">
              <thead>
                <tr>
                  <th style={{ width: "38px" }} className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">م</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">كود المعدة</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">الصلاحية</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">عداد الساعات</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">ساعات التشغيل</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">السائق</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">الديزل (لتر)</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">ملاحظات</th>
                  <th className="p-2 text-right text-[10.5px] font-semibold text-[#4a5a6d] bg-[#f7f9fc] border-b-[#e4e9f1]">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {!recordsLoading && pending.length > 0 ? pending.map(renderPendingItem) : null}
              </tbody>
            </table>
          </div>
          {!recordsLoading && records.length > 0 && pending.length === 0 && (
            <div className="mini-note mt-2 border-t-[#f1f4f9] pt-2">
              <CheckCircle2 size={14} className="shrink-0 text-[#0f7a54]" />
              <span className="ml-1 text-[11px] font-semibold text-[#0f7a54]">كل معدات {prevDayLabel} تم تسجيلها في {formatDate(date)}</span>
            </div>
          )}
          {!recordsLoading && records.length === 0 && (
            <div className="mini-note mt-2 border-t-[#f1f4f9] pt-2 text-center">
              <span className="text-[11px] text-[#6b7a8c]">لا توجد سجلات مسجلة قبل هذا التاريخ</span>
            </div>
          )}
          <div className="mini-note mt-2 border-t-[#f1f4f9] pt-2 text-[10.5px] text-[#6b7a8c]">
            التاريخ بيتحدث تلقائياً لتاريخ اليوم بعد كل حفظ. ساعات التشغيل تُضاف على العداد، وكل حفظ يُسجل في تاب سجل ساعات التشغيل فوراً.
          </div>
        </div>
      </div>

      {stopOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-2 md:p-4" onClick={() => !stopping && setStopOpen(false)}>
          <div className="bg-[#fcfdff] border border-[#e4e9f1] rounded-lg shadow-xl w-full max-w-md p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-[#0d2b4e] flex items-center gap-2">
                  <CalendarOff size={18} className="text-[#e11d48]" />
                  اليوم متوقف
                </h3>
                <p className="text-[13px] text-[#6b7a8c] mt-1">
                  سيتم نسخ بيانات اليوم السابق ({prevDayLabel}) إلى{" "}
                  <b>{formatDate(date)}</b> وتسجيلها كمتوقفة — {pending.length} معدة.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStopOpen(false)}
                disabled={stopping}
                className="p-1.5 rounded-lg text-[#6b7a8c] hover:text-[#0d2b4e] hover:bg-[#f7f9fc] disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>
            <div>
              <label className={labelCls} htmlFor="stop-note">الملحوظة</label>
              <textarea
                id="stop-note"
                value={stopNote}
                onChange={(e) => setStopNote(e.target.value)}
                rows={3}
                autoFocus
                placeholder="مثال: توقف بسبب الأمطار / عطلة رسمية"
                className={cn(inputCls, "resize-none")}
              />
            </div>
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={() => setStopOpen(false)}
                disabled={stopping}
                className="rounded-lg border border-[#dbe2ec] text-[#6b7a8c] px-4 py-2 text-[13px] font-semibold hover:bg-[#f7f9fc] disabled:opacity-60"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleStopDay}
                disabled={stopping}
                className="flex items-center gap-2 rounded-lg bg-[#1668b3] hover:bg-[#155ea0] text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
              >
                {stopping ? <Loader2 size={15} className="animate-spin" /> : <CalendarOff size={15} />}
                تأكيد توقف اليوم
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
