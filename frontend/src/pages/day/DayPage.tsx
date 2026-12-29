import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  Save,
  Loader2,
  Search,
  AlertTriangle,
  CheckCircle2,
  CalendarOff,
  X,
  CloudOff,
  Clock,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import {
  cn,
  todayLocal,
  toNumberOrNull,
  formatDate,
  trackingModeAppliesHours,
  CONDITION_LABELS,
} from "@/lib/utils";
import { getApiError } from "@/lib/api";
import { isQueued } from "@/lib/offline/queue";
import { saveDailyLog, getDayGrid, productivityTypes } from "@/services/dailylogs";
import {
  createEquipment,
  registerEquipment,
  updateEquipment,
  removeEquipmentFromDate,
} from "@/services/equipments";
import { projectOptions, listSectors } from "@/services/projects";
import type { SectorRow } from "@/services/projects";
import type { DailyLog, DayGridEntry, Project, TrackingMode } from "@/types";
import { useProjectForm } from "@/hooks/useProjectForm";
import { useAuth } from "@/context/AuthContext";

type ConditionValue = "" | "GOOD" | "BROKEN" | "STOPPED";

interface RowValues {
  condition: ConditionValue;
  endMeter: string;
  operatingHours: string;
  diesel: string;
  productivityType: string;
  productivityCount: string;
  notes: string;
}

type CellKey = keyof RowValues;

/** ترتيب أعمدة الإدخال (في اتجاه DOM من اليمين لليسار) — يُستخدم في التنقل بالكيبورد */
const EDIT_COLS: CellKey[] = [
  "condition",
  "endMeter",
  "operatingHours",
  "diesel",
  "productivityType",
  "productivityCount",
  "notes",
];

type UiStatus = "idle" | "saving" | "saved" | "queued" | "review" | "error";
interface RowUi {
  status: UiStatus;
  error: string | null;
}

const EMPTY_VALUES: RowValues = {
  condition: "",
  endMeter: "",
  operatingHours: "",
  diesel: "",
  productivityType: "",
  productivityCount: "",
  notes: "",
};

function valuesFromToday(t: DailyLog): RowValues {
  return {
    condition: (t.condition ?? "") as ConditionValue,
    endMeter: t.endMeter != null ? String(t.endMeter) : "",
    operatingHours: t.operatingHours != null ? String(t.operatingHours) : "",
    diesel: t.diesel != null ? String(t.diesel) : "",
    productivityType: t.productivityType ?? "",
    productivityCount: t.productivityCount != null ? String(t.productivityCount) : "",
    notes: t.notes ?? "",
  };
}

/**
 * القيم الابتدائية للصف:
 * - إن وُجد سجل بتاريخ اليوم → قيمه (وضع تعديل).
 * - وإلا → من آخر سجل سابق مع ترك الخمسة المستثناة فارغة:
 *   الديزل، ساعات التشغيل، نوع الإنتاجية، عدد الإنتاجية، الملاحظات.
 */
function initialValues(entry: DayGridEntry): RowValues {
  const t = entry.today;
  if (t) return valuesFromToday(t);
  const p = entry.previous;
  const meter = p?.endMeter ?? entry.baseline?.meter ?? null;
  return {
    condition: (p?.condition ?? "") as ConditionValue,
    endMeter: meter != null ? String(meter) : "",
    operatingHours: "",
    diesel: "",
    productivityType: "",
    productivityCount: "",
    notes: "",
  };
}

function sameValues(a: RowValues, b: RowValues): boolean {
  return (
    a.condition === b.condition &&
    a.endMeter === b.endMeter &&
    a.operatingHours === b.operatingHours &&
    a.diesel === b.diesel &&
    a.productivityType === b.productivityType &&
    a.productivityCount === b.productivityCount &&
    a.notes === b.notes
  );
}

function validateValues(entry: DayGridEntry, v: RowValues): Partial<Record<CellKey, string>> {
  const errs: Partial<Record<CellKey, string>> = {};
  const num = (k: CellKey): number | null => {
    const raw = v[k].trim();
    if (raw === "") return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      errs[k] = "أدخل رقمًا صحيحًا";
      return null;
    }
    if (n < 0) {
      errs[k] = "القيمة لا يمكن أن تكون سالبة";
      return null;
    }
    return n;
  };
  const hoursOk = trackingModeAppliesHours(entry.equipment.trackingMode);
  const endMeter = hoursOk ? num("endMeter") : null;
  if (hoursOk) num("operatingHours");
  num("diesel");
  num("productivityCount");
  if (hoursOk && entry.baseline && endMeter != null && endMeter < entry.baseline.meter) {
    errs.endMeter = `العداد أقل من آخر قراءة (${entry.baseline.meter}) بتاريخ ${formatDate(entry.baseline.date)}`;
  }
  return errs;
}

function conditionTextCls(value: string): string {
  if (value === "GOOD") return "text-emerald-700 font-semibold";
  if (value === "BROKEN") return "text-red-700 font-semibold";
  if (value === "STOPPED") return "text-amber-600 font-semibold";
  return "text-slate-500";
}

/** خلفية خلية الصلاحية بنفس ألوان شيت الإكسل (صالح/متوقف/عاطل) */
function conditionBgCls(value: string): string {
  if (value === "GOOD") return "bg-emerald-50";
  if (value === "BROKEN") return "bg-red-50";
  if (value === "STOPPED") return "bg-amber-50";
  return "";
}

/* ==================== صف الشبكة (مغلّف بـ memo) ==================== */

interface GridRowProps {
  entry: DayGridEntry;
  values: RowValues;
  ui: RowUi;
  dirty: boolean;
  /** لم يُسجَّل لهذا اليوم بعد — لازم يظل قابلًا للحفظ حتى بدون تغيير القيم */
  pending: boolean;
  /** أسماء الخلايا غير الصالحة مفصولة بفاصلة (نص بسيط حتى لا يكسر memo) */
  invalidCells: string;
  errorText: string;
  visibleIndex: number;
  rowNumber: number;
  showProject: boolean;
  showSector: boolean;
  showEdit: boolean;
  onCellChange: (eqId: number, key: CellKey, value: string) => void;
  onSave: (eqId: number) => void;
  onEdit: (eqId: number) => void;
  onAdd: (eqId: number) => void;
  onRemove: (eqId: number) => void;
}

const inputCls =
  "w-full h-7 bg-transparent px-1.5 text-[13px] outline-none rounded-[2px] focus:bg-white focus:ring-2 focus:ring-inset focus:ring-[#1668b3] disabled:opacity-60";
const cellTdCls = "border-b border-l border-[#dbe2ec] p-0 align-middle h-9";
const readOnlyTdCls =
  "border-b border-l border-[#dbe2ec] px-2 align-middle h-9 bg-[#f7f9fc] text-[12px] text-slate-600 whitespace-nowrap";

const GridRow = memo(function GridRow({
  entry,
  values,
  ui,
  dirty,
  pending,
  invalidCells,
  errorText,
  visibleIndex,
  rowNumber,
  showProject,
  showSector,
  showEdit,
  onCellChange,
  onSave,
  onEdit,
  onAdd,
  onRemove,
}: GridRowProps) {
  const eq = entry.equipment;
  const eqId = eq.id;
  const hoursOk = trackingModeAppliesHours(eq.trackingMode);
  const saving = ui.status === "saving";
  const invalid = (key: CellKey) => invalidCells.split(",").includes(key);
  const rowBg =
    ui.status === "error" ? "#fef2f2" : dirty ? "#f0f7ff" : "#ffffff";
  const rowError = ui.status === "error" ? ui.error : errorText;
  const colCount = 10 + (showProject ? 1 : 0) + (showSector ? 1 : 0);
  const stickyCellStyle = (start: number): CSSProperties => ({
    position: "sticky",
    insetInlineStart: start,
    zIndex: 5,
    backgroundColor: rowBg,
  });
  const attrs = (col: number, key: CellKey) => ({
    "data-row": visibleIndex,
    "data-col": col,
    "data-eq-id": eqId,
    "data-key": key,
  });

  return (
    <>
      <tr data-eq-row={eqId} style={{ backgroundColor: rowBg }}>
        <td
          className="border-b border-l border-[#dbe2ec] text-center text-[12px] text-slate-500 tabular-nums"
          style={{ ...stickyCellStyle(0), width: 44, minWidth: 44 }}
        >
          {rowNumber}
        </td>
        <td
          className="border-b border-l border-[#dbe2ec] px-1.5 font-mono text-[12px] font-bold text-primary-700 whitespace-nowrap"
          style={{ ...stickyCellStyle(44), width: 84, minWidth: 84 }}
          title={`${eq.code} — ${eq.name}`}
        >
          {eq.code}
        </td>
        {showProject && (
          <td className={cn(readOnlyTdCls, "max-w-[130px] truncate")} title={eq.project?.name}>
            {eq.project?.name || "—"}
          </td>
        )}
        {showSector && (
          <td className={cn(readOnlyTdCls, "max-w-[120px] truncate")} title={eq.sector?.name}>
            {eq.sector?.name || "—"}
          </td>
        )}

        {/* الصلاحية */}
        <td className={cn(cellTdCls, "min-w-[96px]")}>
          <select
            {...attrs(0, "condition")}
            value={values.condition}
            disabled={saving}
            onChange={(e) => onCellChange(eqId, "condition", e.target.value)}
            className={cn(
              inputCls,
              "cursor-pointer text-[12px]",
              conditionTextCls(values.condition),
              conditionBgCls(values.condition),
              invalid("condition") && "ring-1 ring-inset ring-red-500"
            )}
            title={CONDITION_LABELS[values.condition] ?? "اختر الصلاحية"}
          >
            <option value="">—</option>
            <option value="GOOD">صالح</option>
            <option value="BROKEN">عاطل</option>
            <option value="STOPPED">متوقف</option>
          </select>
        </td>

        {/* نهاية العداد */}
        <td className={cn(cellTdCls, "min-w-[104px]")}>
          {hoursOk ? (
            <input
              {...attrs(1, "endMeter")}
              type="number"
              step="any"
              dir="ltr"
              inputMode="decimal"
              value={values.endMeter}
              disabled={saving}
              onChange={(e) => onCellChange(eqId, "endMeter", e.target.value)}
              placeholder="0"
              className={cn(
                inputCls,
                "tabular-nums text-slate-800",
                invalid("endMeter") && "ring-1 ring-inset ring-red-500"
              )}
            />
          ) : (
            <div
              className="h-9 flex items-center justify-center text-[12px] text-slate-400 bg-[#f7f9fc]"
              title="هذه المعدة تتبع الكيلومترات فقط"
            >
              —
            </div>
          )}
        </td>

        {/* ساعات التشغيل */}
        <td className={cn(cellTdCls, "min-w-[94px]")}>
          {hoursOk ? (
            <input
              {...attrs(2, "operatingHours")}
              type="number"
              step="any"
              dir="ltr"
              inputMode="decimal"
              value={values.operatingHours}
              disabled={saving}
              onChange={(e) => onCellChange(eqId, "operatingHours", e.target.value)}
              placeholder="0"
              className={cn(
                inputCls,
                "tabular-nums text-slate-800",
                invalid("operatingHours") && "ring-1 ring-inset ring-red-500"
              )}
            />
          ) : (
            <div
              className="h-9 flex items-center justify-center text-[12px] text-slate-400 bg-[#f7f9fc]"
              title="هذه المعدة تتبع الكيلومترات فقط"
            >
              —
            </div>
          )}
        </td>

        {/* الديزل */}
        <td className={cn(cellTdCls, "min-w-[92px]")}>
          <input
            {...attrs(3, "diesel")}
            type="number"
            step="any"
            dir="ltr"
            inputMode="decimal"
            value={values.diesel}
            disabled={saving}
            onChange={(e) => onCellChange(eqId, "diesel", e.target.value)}
            placeholder="0"
            className={cn(
              inputCls,
              "tabular-nums text-slate-800",
              invalid("diesel") && "ring-1 ring-inset ring-red-500"
            )}
          />
        </td>

        {/* نوع الإنتاجية */}
        <td className={cn(cellTdCls, "min-w-[120px]")}>
          <input
            {...attrs(4, "productivityType")}
            type="text"
            list="day-productivity-types"
            value={values.productivityType}
            disabled={saving}
            onChange={(e) => onCellChange(eqId, "productivityType", e.target.value)}
            placeholder="رحلات / م³ / طن أسفلت"
            className={cn(
              inputCls,
              "text-slate-800 placeholder:text-slate-300",
              invalid("productivityType") && "ring-1 ring-inset ring-red-500"
            )}
          />
        </td>

        {/* عدد الإنتاجية */}
        <td className={cn(cellTdCls, "min-w-[86px]")}>
          <input
            {...attrs(5, "productivityCount")}
            type="number"
            step="any"
            dir="ltr"
            inputMode="decimal"
            value={values.productivityCount}
            disabled={saving}
            onChange={(e) => onCellChange(eqId, "productivityCount", e.target.value)}
            placeholder="0"
            className={cn(
              inputCls,
              "tabular-nums text-slate-800",
              invalid("productivityCount") && "ring-1 ring-inset ring-red-500"
            )}
          />
        </td>

        {/* ملاحظات */}
        <td className={cn(cellTdCls, "min-w-[150px]")}>
          <input
            {...attrs(6, "notes")}
            type="text"
            value={values.notes}
            disabled={saving}
            onChange={(e) => onCellChange(eqId, "notes", e.target.value)}
            placeholder="ملاحظة..."
            className={cn(
              inputCls,
              "text-slate-800 placeholder:text-slate-300",
              invalid("notes") && "ring-1 ring-inset ring-red-500"
            )}
          />
        </td>

        {/* إجراء */}
        <td className="border-b border-l border-[#dbe2ec] px-1 align-middle h-9 text-center whitespace-nowrap">
          <div className="flex items-center justify-center gap-1">
            {saving ? (
              <Loader2 size={15} className="animate-spin text-slate-500" />
            ) : ui.status === "saved" ? (
              <CheckCircle2 size={17} className="text-[#0f7a54]" aria-label="تم الحفظ" />
            ) : ui.status === "queued" ? (
              <span title="محفوظ على الجهاز — في طابور المزامنة">
                <CloudOff size={15} className="text-amber-600" />
              </span>
            ) : ui.status === "review" ? (
              <span title="مرسل للمراجعة — بانتظار الاعتماد">
                <Clock size={15} className="text-sky-600" />
              </span>
            ) : (
              <>
                {dirty && <span className="w-1.5 h-1.5 rounded-full bg-[#1668b3] shrink-0" />}
                {ui.status === "error" && (
                  <AlertTriangle size={14} className="text-red-600 shrink-0" />
                )}
                <button
                  type="button"
                  onClick={() => onSave(eqId)}
                  disabled={(!dirty && !pending) || invalidCells.length > 0}
                  className="h-7 px-2 rounded-md text-[12px] font-semibold bg-primary-700 text-white hover:bg-primary-800 disabled:bg-slate-100 disabled:text-slate-400 transition-colors"
                >
                  حفظ
                </button>
              </>
            )}
            {showEdit && (
              <button
                type="button"
                onClick={() => onEdit(eqId)}
                title="?????"
                className="h-7 w-7 flex items-center justify-center rounded-md border border-amber-200 text-amber-700 hover:bg-amber-50 transition-colors"
              >
                <Pencil size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={() => onAdd(eqId)}
              title="إضافة معدة جديدة"
              className="h-7 w-7 flex items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 transition-colors"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => onRemove(eqId)}
              title="حذف أو نقل المعدة"
              className="h-7 w-7 flex items-center justify-center rounded-md border border-red-200 text-red-600 hover:bg-red-50 transition-colors"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </td>
      </tr>
      {rowError && (
        <tr style={{ backgroundColor: rowBg }}>
          <td
            colSpan={colCount}
            className="border-b border-l border-[#dbe2ec] px-2 py-1 text-[11px] font-semibold text-red-700 bg-red-50/70"
          >
            {rowError}
          </td>
        </tr>
      )}
    </>
  );
});

/* ==================== الصفحة ==================== */

export default function DayPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { isStale } = useProjectForm();
  const { user } = useAuth();
  const isStaleRef = useRef(isStale);
  isStaleRef.current = isStale;

  const [date, setDate] = useState(todayLocal());
  const [projects, setProjects] = useState<Pick<Project, "id" | "code" | "name">[]>([]);
  const [projectFilter, setProjectFilter] = useState("");
  const [sectors, setSectors] = useState<SectorRow[]>([]);
  const [sectorFilter, setSectorFilter] = useState("");
  const [search, setSearch] = useState("");
  const [typeOptions, setTypeOptions] = useState<string[]>([]);

  const [entries, setEntries] = useState<DayGridEntry[]>([]);
  const [lastLogDate, setLastLogDate] = useState<string | null>(null);
  const [gridLoading, setGridLoading] = useState(true);
  const [filtersDirty, setFiltersDirty] = useState(false);
  const [values, setValues] = useState<Record<number, RowValues>>({});
  const [initial, setInitial] = useState<Record<number, RowValues>>({});
  const [ui, setUi] = useState<Record<number, RowUi>>({});
  const [recorded, setRecorded] = useState<Set<number>>(new Set());

  const [savingAll, setSavingAll] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const [stopOpen, setStopOpen] = useState(false);
  const [stopNote, setStopNote] = useState("");
  const [stopping, setStopping] = useState(false);

  // نافذة إجراءات الصف: حذف / نقل
  const [actionTarget, setActionTarget] = useState<DayGridEntry | null>(null);
  const [actionMode, setActionMode] = useState<"choice" | "transfer">("choice");
  const [transferProjectId, setTransferProjectId] = useState("");
  const [transferSectorId, setTransferSectorId] = useState("");
  const [transferSectors, setTransferSectors] = useState<SectorRow[]>([]);
  const [actionBusy, setActionBusy] = useState(false);

  // نافذة إضافة معدة جديدة
  const [addTarget, setAddTarget] = useState<DayGridEntry | null>(null);
  const [addSectors, setAddSectors] = useState<SectorRow[]>([]);
  const [addBusy, setAddBusy] = useState(false);
  const [addForm, setAddForm] = useState({
    code: "",
    name: "",
    projectId: "",
    sectorId: "",
    trackingMode: "BOTH" as TrackingMode,
    meter: "",
  });

  // ????? ????? ?????? / ??? ????? (ROOT ???)
  const [editTarget, setEditTarget] = useState<DayGridEntry | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editSectors, setEditSectors] = useState<SectorRow[]>([]);
  const [editForm, setEditForm] = useState({
    code: "",
    name: "",
    projectId: "",
    sectorId: "",
    trackingMode: "BOTH" as TrackingMode,
    condition: "" as ConditionValue,
    endMeter: "",
    operatingHours: "",
    diesel: "",
    productivityType: "",
    productivityCount: "",
    notes: "",
  });

  const entriesRef = useRef<DayGridEntry[]>([]);
  entriesRef.current = entries;
  const valuesRef = useRef<Record<number, RowValues>>({});
  valuesRef.current = values;
  const initialRef = useRef<Record<number, RowValues>>({});
  initialRef.current = initial;
  const todayRef = useRef<Map<number, DailyLog>>(new Map());
  const savingRef = useRef<Set<number>>(new Set());
  const savedTimersRef = useRef<Map<number, number>>(new Map());
  const focusAfterLoadRef = useRef<number | null>(null);
  const pendingLoadRef = useRef(false);
  const visibleRef = useRef<DayGridEntry[]>([]);

  useEffect(() => {
    return () => {
      savedTimersRef.current.forEach((t) => window.clearTimeout(t));
      savedTimersRef.current.clear();
    };
  }, []);

  /* ---------- تحميل البيانات ---------- */

  const loadGrid = useCallback(async () => {
    setGridLoading(true);
    setEntries([]);
    setValues({});
    setInitial({});
    setUi({});
    setRecorded(new Set());
    const pid = projectFilter ? Number(projectFilter) : undefined;
    const sid = projectFilter && sectorFilter ? Number(sectorFilter) : undefined;
    try {
      const res = await getDayGrid({ date, projectId: pid, sectorId: sid });
      const vals: Record<number, RowValues> = {};
      const ini: Record<number, RowValues> = {};
      const uiInit: Record<number, RowUi> = {};
      const todayMap = new Map<number, DailyLog>();
      const recSet = new Set<number>();
      for (const en of res.entries) {
        const iv = initialValues(en);
        vals[en.equipment.id] = iv;
        ini[en.equipment.id] = iv;
        uiInit[en.equipment.id] = { status: "idle", error: null };
        if (en.today) {
          todayMap.set(en.equipment.id, en.today);
          recSet.add(en.equipment.id);
        }
      }
      todayRef.current = todayMap;
      setEntries(res.entries);
      setValues(vals);
      setInitial(ini);
      setUi(uiInit);
      setRecorded(recSet);
      setLastLogDate(res.lastLogDate);
    } catch (err) {
      toast.error(getApiError(err));
      setLastLogDate(null);
    } finally {
      setGridLoading(false);
      setFiltersDirty(false);
    }
  }, [date, projectFilter, sectorFilter]);

  // التحميل الأول فقط عند فتح الصفحة — بعد كده زر «بحث» هو اللي يعيد التحميل
  useEffect(() => {
    void loadGrid();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    projectOptions()
      .then(setProjects)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const pid = projectFilter ? Number(projectFilter) : undefined;
    listSectors(pid)
      .then((s) => {
        setSectors(s);
        if (sectorFilter && !s.some((x) => String(x.id) === sectorFilter)) {
          setSectorFilter("");
        }
      })
      .catch(() => setSectors([]));
  }, [projectFilter]);

  useEffect(() => {
    productivityTypes()
      .then(setTypeOptions)
      .catch(() => {});
  }, []);

  // الانتقال لتعديل سجل من صفحة أخرى: اذهب لتاريخ السجل ثم ركّز على صفه
  useEffect(() => {
    const edit = (location.state as { edit?: DailyLog } | null)?.edit;
    if (edit) {
      pendingLoadRef.current = true;
      focusAfterLoadRef.current = edit.equipmentId;
      setDate(edit.date.slice(0, 10));
      navigate(location.pathname, { replace: true, state: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // إعادة تحميل بعد تغيير التاريخ برمجيًا (فتح سجل للتعديل من صفحة أخرى)
  useEffect(() => {
    if (!pendingLoadRef.current) return;
    pendingLoadRef.current = false;
    void loadGrid();
  }, [date, loadGrid]);

  useEffect(() => {
    const id = focusAfterLoadRef.current;
    if (id == null || gridLoading || entries.length === 0) return;
    focusAfterLoadRef.current = null;
    const el = document.querySelector(`[data-eq-row="${id}"]`);
    el?.scrollIntoView({ block: "center" });
    (el?.querySelector("input,select") as HTMLElement | null)?.focus();
  }, [entries, gridLoading]);

  /* ---------- حماية التعديلات غير المحفوظة ---------- */

  const confirmDiscard = useCallback((): boolean => {
    const hasDirty = entriesRef.current.some((en) => {
      const v = valuesRef.current[en.equipment.id];
      const i = initialRef.current[en.equipment.id];
      return !!v && !!i && !sameValues(v, i);
    });
    if (!hasDirty) return true;
    return window.confirm("توجد تعديلات غير محفوظة في الجدول — هل تريد المتابعة وتجاهلها؟");
  }, []);

  const isAnyDirty = useMemo(
    () =>
      entries.some((en) => {
        const v = values[en.equipment.id];
        const i = initial[en.equipment.id];
        return !!v && !!i && !sameValues(v, i);
      }),
    [entries, values, initial]
  );

  useEffect(() => {
    if (!isAnyDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isAnyDirty]);

  /* ---------- تعديل الخلايا ---------- */

  const markRecorded = useCallback((id: number) => {
    setRecorded((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const clearTransientUi = useCallback((eqId: number) => {
    setUi((prev) => {
      const cur = prev[eqId];
      if (!cur || cur.status === "idle" || cur.status === "saving") return prev;
      return { ...prev, [eqId]: { status: "idle", error: null } };
    });
  }, []);

  const updateCell = useCallback(
    (eqId: number, key: CellKey, raw: string) => {
      const entry = entriesRef.current.find((e) => e.equipment.id === eqId);
      if (!entry) return;
      setValues((prev) => {
        const cur = prev[eqId];
        if (!cur) return prev;
        const next: RowValues = { ...cur, [key]: raw } as RowValues;
        const hoursOk = trackingModeAppliesHours(entry.equipment.trackingMode);
        const b = entry.baseline;
        if (hoursOk && b) {
          if (key === "operatingHours") {
            if (raw.trim() === "") {
              next.endMeter = String(b.meter);
            } else {
              const h = Number(raw);
              if (Number.isFinite(h)) next.endMeter = String(b.meter + h);
            }
          } else if (key === "endMeter") {
            if (raw.trim() !== "") {
              const m = Number(raw);
              if (Number.isFinite(m)) next.operatingHours = String(m - b.meter);
            }
          }
        }
        return { ...prev, [eqId]: next };
      });
      clearTransientUi(eqId);
    },
    [clearTransientUi]
  );

  /** كتابة قيمة خلية بدون ربط تلقائي (للّصق، Ctrl+D، وEsc) */
  const setCellRaw = useCallback(
    (eqId: number, key: CellKey, raw: string) => {
      setValues((prev) => {
        const cur = prev[eqId];
        if (!cur) return prev;
        return { ...prev, [eqId]: { ...cur, [key]: raw } as RowValues };
      });
      clearTransientUi(eqId);
    },
    [clearTransientUi]
  );

  const revertCell = useCallback(
    (eqId: number, key: CellKey) => {
      const init = initialRef.current[eqId];
      if (!init) return;
      setCellRaw(eqId, key, init[key]);
    },
    [setCellRaw]
  );

  /* ---------- الحفظ ---------- */

  type SaveOutcome = "saved" | "queued" | "review" | "invalid" | "failed" | "skipped";

  const scheduleSavedReset = useCallback((eqId: number) => {
    const existing = savedTimersRef.current.get(eqId);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      savedTimersRef.current.delete(eqId);
      setUi((prev) => {
        const cur = prev[eqId];
        if (!cur || cur.status !== "saved") return prev;
        return { ...prev, [eqId]: { status: "idle", error: null } };
      });
    }, 2600);
    savedTimersRef.current.set(eqId, timer);
  }, []);

  const saveRow = useCallback(
    async (eqId: number, notify = true): Promise<SaveOutcome> => {
      if (savingRef.current.has(eqId)) return "skipped";
      const entry = entriesRef.current.find((e) => e.equipment.id === eqId);
      const v = valuesRef.current[eqId];
      const init = initialRef.current[eqId];
      if (!entry || !v || !init) return "failed";
      const todayId = todayRef.current.get(eqId)?.id;
      // السجل غير المسجّل لهذا اليوم لازم يُحفظ حتى لو لم تتغير قيمه،
      // أما السجل الموجود اليوم فلا نعيد حفظه بدون تعديل.
      if (todayId && sameValues(v, init)) return "skipped";

      const errs = validateValues(entry, v);
      const errKeys = Object.keys(errs) as CellKey[];
      if (errKeys.length > 0) {
        const msg = errs[errKeys[0]] ?? "قيمة غير صالحة";
        setUi((prev) => ({ ...prev, [eqId]: { status: "error", error: msg } }));
        if (notify) toast.error(msg);
        return "invalid";
      }

      if (isStaleRef.current) {
        const msg = "انتهى سياق النموذج — يرجى إعادة فتح الصفحة والمحاولة من جديد";
        setUi((prev) => ({ ...prev, [eqId]: { status: "error", error: msg } }));
        if (notify) toast.error(msg);
        return "failed";
      }

      savingRef.current.add(eqId);
      const existing = savedTimersRef.current.get(eqId);
      if (existing) {
        window.clearTimeout(existing);
        savedTimersRef.current.delete(eqId);
      }
      setUi((prev) => ({ ...prev, [eqId]: { status: "saving", error: null } }));

      const eq = entry.equipment;
      const hoursOk = trackingModeAppliesHours(eq.trackingMode);

      try {
        const res = await saveDailyLog({
          ...(todayId ? { id: todayId } : {}),
          date,
          equipmentId: eq.id,
          endMeter: hoursOk ? toNumberOrNull(v.endMeter) : null,
          operatingHours: hoursOk ? toNumberOrNull(v.operatingHours) : null,
          diesel: toNumberOrNull(v.diesel),
          productivityType: v.productivityType.trim() || null,
          productivityCount: toNumberOrNull(v.productivityCount),
          condition: v.condition || null,
          notes: v.notes.trim() || null,
          clientRequestId: crypto.randomUUID(),
          context: {
            projectId: eq.projectId ?? null,
            projectCode: eq.project?.code ?? null,
            sectorId: eq.sectorId ?? null,
            projectName: eq.project?.name ?? null,
            sectorName: eq.sector?.name ?? null,
            equipmentCode: eq.code,
            equipmentName: eq.name,
            contextSource:
              eq.projectId != null || eq.sectorId != null ? "SNAPSHOT" : "UNKNOWN",
            capturedAt: new Date().toISOString(),
            attestation: null,
          },
        });

        if (isQueued(res)) {
          markRecorded(eqId);
          setUi((prev) => ({ ...prev, [eqId]: { status: "queued", error: null } }));
          if (notify) {
            toast("تم حفظ اليومية على الجهاز — ستُرسل للسيرفر تلقائيًا عند عودة الاتصال", {
              icon: "📴",
            });
          }
          return "queued";
        }

        if ("pendingReview" in res) {
          markRecorded(eqId);
          setUi((prev) => ({ ...prev, [eqId]: { status: "review", error: null } }));
          if (notify) {
            toast("تم إرسال السجل للمراجعة — بانتظار اعتماد ROOT/ADMIN", { icon: "⏳" });
          }
          return "review";
        }

        const record = res.record;
        todayRef.current.set(eqId, record);
        markRecorded(eqId);
        setEntries((prev) =>
          prev.map((en) => (en.equipment.id === eqId ? { ...en, today: record } : en))
        );
        const nv = valuesFromToday(record);
        setInitial((prev) => ({ ...prev, [eqId]: nv }));
        setValues((prev) => ({ ...prev, [eqId]: nv }));
        setUi((prev) => ({ ...prev, [eqId]: { status: "saved", error: null } }));
        scheduleSavedReset(eqId);
        if (notify) {
          toast.success(todayId ? "تم تحديث السجل بنجاح" : "تم حفظ السجل الجديد في قاعدة البيانات");
        }
        return "saved";
      } catch (err) {
        const msg = getApiError(err);
        setUi((prev) => ({ ...prev, [eqId]: { status: "error", error: msg } }));
        if (notify) toast.error(msg);
        return "failed";
      } finally {
        savingRef.current.delete(eqId);
      }
    },
    [date, markRecorded, scheduleSavedReset]
  );

  const handleSaveAll = useCallback(async () => {
    if (savingAll) return;
    const ids = entriesRef.current
      .filter((en) => {
        const id = en.equipment.id;
        const v = valuesRef.current[id];
        const i = initialRef.current[id];
        if (!v || !i) return false;
        // «حفظ» يحفظ كل المعدات: غير المسجّلة اليوم حتى بدون تغيير + أي صف معدّل.
        return !recorded.has(id) || !sameValues(v, i);
      })
      .map((en) => en.equipment.id);

    if (ids.length === 0) {
      toast(
        entriesRef.current.length === 0
          ? "لا توجد معدات للحفظ"
          : "كل المعدات مسجّلة بالفعل لهذا اليوم",
        { icon: "ℹ️" }
      );
      return;
    }

    setSavingAll(true);
    setProgress({ done: 0, total: ids.length });

    let saved = 0;
    let queued = 0;
    let review = 0;
    let failed = 0;
    let cursor = 0;

    const worker = async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++];
        const outcome = await saveRow(id, false);
        if (outcome === "saved") saved++;
        else if (outcome === "queued") queued++;
        else if (outcome === "review") review++;
        else if (outcome === "failed" || outcome === "invalid") failed++;
        setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
      }
    };

    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, () => worker()));

    const doneCount = saved + queued + review;
    if (failed === 0) {
      if (queued > 0 || review > 0) {
        const parts: string[] = [];
        if (saved > 0) parts.push(`حفظ ${saved}`);
        if (queued > 0) parts.push(`${queued} في طابور المزامنة`);
        if (review > 0) parts.push(`${review} للمراجعة`);
        toast(`تم إرسال ${doneCount} صف: ${parts.join("، ")}`, { icon: queued ? "📴" : "⏳" });
      } else {
        toast.success(`تم حفظ ${saved} صف بنجاح`);
      }
    } else {
      toast.error(`تم حفظ ${doneCount} صف، وفشل ${failed} صف — راجع الصفوف المظللة بالأحمر`);
    }
    setSavingAll(false);
    setProgress(null);
  }, [savingAll, saveRow, recorded]);

  /* ---------- التنقل بالكيبورد داخل الشبكة ---------- */

  const focusCell = useCallback((row: number, col: number) => {
    if (row < 0 || col < 0) return;
    const el = document.querySelector<HTMLElement>(
      `.day-grid [data-row="${row}"][data-col="${col}"]`
    );
    if (!el) return;
    if ((el as HTMLInputElement).disabled) return;
    el.focus();
    if (el instanceof HTMLInputElement) {
      try {
        el.select();
      } catch {
        // بعض أنواع input لا تدعم select
      }
    }
  }, []);

  const handleGridKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      const cellEl = target.closest<HTMLElement>("[data-col]");
      if (!cellEl) return;
      const col = Number(cellEl.dataset.col);
      const row = Number(cellEl.dataset.row);
      if (Number.isNaN(col) || Number.isNaN(row)) return;

      const input = target instanceof HTMLInputElement ? target : null;
      const eqIdRaw = cellEl.dataset.eqId;
      const eqId = eqIdRaw ? Number(eqIdRaw) : null;
      const key = cellEl.dataset.key as CellKey | undefined;

      if (e.key === "Enter") {
        e.preventDefault();
        focusCell(e.shiftKey ? row - 1 : row + 1, col);
        return;
      }

      if (e.key === "Escape" && input && eqId != null && key) {
        e.preventDefault();
        revertCell(eqId, key);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === "d" || e.key === "D") && input && eqId != null && key) {
        e.preventDefault();
        const prevRow = visibleRef.current[row - 1];
        if (!prevRow) return;
        const prevVal = valuesRef.current[prevRow.equipment.id]?.[key];
        if (prevVal != null) setCellRaw(eqId, key, prevVal);
        return;
      }

      if (!input) return; // select: الأسهم الأصلية للاختيار

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        focusCell(e.key === "ArrowDown" ? row + 1 : row - 1, col);
        return;
      }

      if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        let atLeftEdge: boolean;
        let atRightEdge: boolean;
        if (input.type === "number") {
          const empty = input.value === "";
          atLeftEdge = empty;
          atRightEdge = empty;
        } else {
          const val = input.value;
          const start = input.selectionStart ?? 0;
          const end = input.selectionEnd ?? 0;
          if (start !== end) return;
          const rtl = getComputedStyle(input).direction === "rtl";
          atLeftEdge = rtl ? end === val.length : start === 0;
          atRightEdge = rtl ? start === 0 : end === val.length;
        }
        if (e.key === "ArrowLeft" && atLeftEdge) {
          e.preventDefault();
          focusCell(row, col + 1);
        } else if (e.key === "ArrowRight" && atRightEdge) {
          e.preventDefault();
          focusCell(row, col - 1);
        }
      }
    },
    [focusCell, revertCell, setCellRaw]
  );

  /** لصق كتلة من Excel (Tab للأعمدة، سطر جديد للصفوف) بداية من الخلية الحالية */
  const handleGridPaste = useCallback(
    (e: ReactClipboardEvent<HTMLDivElement>) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;
      const row = Number(target.dataset.row);
      const col = Number(target.dataset.col);
      if (Number.isNaN(row) || Number.isNaN(col)) return;
      const text = e.clipboardData.getData("text/plain");
      if (!text || (!text.includes("\t") && !text.includes("\n") && !text.includes("\r"))) return;
      e.preventDefault();
      const lines = text.replace(/\r/g, "").split("\n");
      while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      lines.forEach((line, dr) => {
        const cells = line.split("\t");
        cells.forEach((cellText, dc) => {
          const colKey = EDIT_COLS[col + dc];
          const targetRow = visibleRef.current[row + dr];
          if (!colKey || !targetRow) return;
          setCellRaw(targetRow.equipment.id, colKey, cellText.trim());
        });
      });
    },
    [setCellRaw]
  );

  /* ---------- «اليوم متوقف» ---------- */

  const stopTargets = useMemo(() => {
    return entries.filter((en) => en.previous && !recorded.has(en.equipment.id));
  }, [entries, recorded]);

  const handleStopDay = async () => {
    const note = stopNote.trim();
    if (!note) {
      toast.error("اكتب الملحوظة أولًا");
      return;
    }
    if (stopTargets.length === 0) {
      toast.error("لا توجد معدات من اليوم السابق لنسخها");
      return;
    }
    setStopping(true);
    const targets = [...stopTargets];
    let ok = 0;
    let queued = 0;
    let review = 0;
    const failures: string[] = [];
    let cursor = 0;

    const worker = async () => {
      while (cursor < targets.length) {
        const rec = targets[cursor++];
        const eq = rec.equipment;
        const hasContext = eq.project?.id != null || eq.sector?.id != null;
        try {
          const res = await saveDailyLog({
            date,
            equipmentId: eq.id,
            endMeter: rec.previous?.endMeter ?? null,
            // عند "توقف اليوم": لا تُنقل قراءات التشغيل/الديزل/الإنتاجية من اليوم السابق
            operatingHours: null,
            diesel: null,
            productivityType: null,
            productivityCount: null,
            condition: "STOPPED",
            notes: note,
            clientRequestId: crypto.randomUUID(),
            context: {
              projectId: eq.project?.id ?? null,
              projectCode: eq.project?.code ?? null,
              sectorId: eq.sector?.id ?? null,
              projectName: eq.project?.name || null,
              sectorName: eq.sector?.name || null,
              equipmentCode: eq.code,
              equipmentName: eq.name,
              contextSource: hasContext ? "SNAPSHOT" : "UNKNOWN",
              capturedAt: new Date().toISOString(),
              attestation: null,
            },
          });
          if (isQueued(res)) queued++;
          else if ("pendingReview" in res) review++;
          else ok++;
        } catch (err) {
          failures.push(`${eq.code}: ${getApiError(err)}`);
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => worker()));
      if (failures.length > 0) {
        toast.error(`تم نسخ ${ok + queued + review} معدة، وتعذّر ${failures.length}: ${failures[0]}`);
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
      await loadGrid();
    } finally {
      setStopping(false);
    }
  };

  /* ---------- إجراءات الصف: إضافة / حذف / نقل ---------- */

  const openAddDialog = useCallback(
    (eqId: number) => {
      const en = entriesRef.current.find((e) => e.equipment.id === eqId);
      if (!en) return;
      setAddTarget(en);
      setAddForm({
        code: "",
        name: "",
        projectId:
          en.equipment.projectId != null ? String(en.equipment.projectId) : projectFilter,
        sectorId: en.equipment.sectorId != null ? String(en.equipment.sectorId) : "",
        trackingMode: "BOTH",
        meter: "",
      });
    },
    [projectFilter]
  );

  const openRemoveDialog = useCallback((eqId: number) => {
    const en = entriesRef.current.find((e) => e.equipment.id === eqId);
    if (!en) return;
    setActionTarget(en);
    setActionMode("choice");
    setTransferProjectId(en.equipment.projectId != null ? String(en.equipment.projectId) : "");
    setTransferSectorId(en.equipment.sectorId != null ? String(en.equipment.sectorId) : "");
  }, []);

  const handleEditRow = useCallback((eqId: number) => {
    const en = entriesRef.current.find((e) => e.equipment.id === eqId);
    if (!en) return;
    const v = valuesRef.current[eqId] ?? initialValues(en);
    setEditTarget(en);
    setEditForm({
      code: en.equipment.code,
      name: en.equipment.name,
      projectId: en.equipment.projectId != null ? String(en.equipment.projectId) : "",
      sectorId: en.equipment.sectorId != null ? String(en.equipment.sectorId) : "",
      trackingMode: en.equipment.trackingMode ?? "BOTH",
      condition: v.condition,
      endMeter: v.endMeter,
      operatingHours: v.operatingHours,
      diesel: v.diesel,
      productivityType: v.productivityType,
      productivityCount: v.productivityCount,
      notes: v.notes,
    });
  }, []);

  useEffect(() => {
    if (!editTarget) return;
    const pid = editForm.projectId ? Number(editForm.projectId) : undefined;
    listSectors(pid)
      .then((list) => {
        setEditSectors(list);
        if (editForm.sectorId && !list.some((x) => String(x.id) === editForm.sectorId)) {
          setEditForm((f) => ({ ...f, sectorId: "" }));
        }
      })
      .catch(() => setEditSectors([]));
  }, [editTarget, editForm.projectId]);

  const handleEditSave = async () => {
    if (!editTarget) return;
    const eq = editTarget.equipment;
    const code = editForm.code.trim().toUpperCase();
    const name = editForm.name.trim();
    if (!code || !name) {
      toast.error("??? ?????? ?????? ???????");
      return;
    }
    if (!editForm.projectId) {
      toast.error("??????? ?????");
      return;
    }
    const projectId = Number(editForm.projectId);
    const sectorId = editForm.sectorId ? Number(editForm.sectorId) : null;

    const eqChanged =
      code !== eq.code ||
      name !== eq.name ||
      projectId !== (eq.projectId ?? -1) ||
      (sectorId ?? null) !== (eq.sectorId ?? null) ||
      editForm.trackingMode !== eq.trackingMode;

    const v: RowValues = {
      condition: editForm.condition,
      endMeter: editForm.endMeter,
      operatingHours: editForm.operatingHours,
      diesel: editForm.diesel,
      productivityType: editForm.productivityType,
      productivityCount: editForm.productivityCount,
      notes: editForm.notes,
    };
    const fakeEntry: DayGridEntry = {
      ...editTarget,
      equipment: { ...eq, trackingMode: editForm.trackingMode },
    };
    const errs = validateValues(fakeEntry, v);
    const errKeys = Object.keys(errs) as CellKey[];
    if (errKeys.length > 0) {
      toast.error(errs[errKeys[0]] ?? "???? ??? ?????");
      return;
    }

    setEditBusy(true);
    try {
      let nextEquipment = eq;
      if (eqChanged) {
        const res = await updateEquipment(eq.id, {
          code,
          name,
          projectId,
          sectorId,
          trackingMode: editForm.trackingMode,
        });
        if ("queued" in res) {
          toast("?? ??? ????? ?????? ?????? ????????", { icon: "??" });
        } else {
          nextEquipment = {
            id: res.id,
            code: res.code,
            name: res.name,
            trackingMode: res.trackingMode,
            projectId: res.projectId ?? null,
            sectorId: res.sectorId ?? null,
            project: res.project ?? null,
            sector: res.sector ?? null,
          };
        }
      }

      const hoursOk = trackingModeAppliesHours(editForm.trackingMode);
      const todayId = todayRef.current.get(eq.id)?.id;
      const logRes = await saveDailyLog({
        ...(todayId ? { id: todayId } : {}),
        date,
        equipmentId: eq.id,
        endMeter: hoursOk ? toNumberOrNull(v.endMeter) : null,
        operatingHours: hoursOk ? toNumberOrNull(v.operatingHours) : null,
        diesel: toNumberOrNull(v.diesel),
        productivityType: v.productivityType.trim() || null,
        productivityCount: toNumberOrNull(v.productivityCount),
        condition: v.condition || null,
        notes: v.notes.trim() || null,
        clientRequestId: crypto.randomUUID(),
        context: {
          projectId: nextEquipment.projectId ?? null,
          projectCode: nextEquipment.project?.code ?? null,
          sectorId: nextEquipment.sectorId ?? null,
          projectName: nextEquipment.project?.name ?? null,
          sectorName: nextEquipment.sector?.name ?? null,
          equipmentCode: nextEquipment.code,
          equipmentName: nextEquipment.name,
          contextSource:
            nextEquipment.projectId != null || nextEquipment.sectorId != null ? "SNAPSHOT" : "UNKNOWN",
          capturedAt: new Date().toISOString(),
          attestation: null,
        },
      });

      if (isQueued(logRes)) {
        markRecorded(eq.id);
        setValues((prev) => ({ ...prev, [eq.id]: v }));
        setInitial((prev) => ({ ...prev, [eq.id]: v }));
        setUi((prev) => ({ ...prev, [eq.id]: { status: "queued", error: null } }));
        toast("?? ??? ??????? ?????? ? ???? ???????? ??? ???? ???????", { icon: "??" });
      } else if ("pendingReview" in logRes) {
        markRecorded(eq.id);
        setValues((prev) => ({ ...prev, [eq.id]: v }));
        setInitial((prev) => ({ ...prev, [eq.id]: v }));
        setUi((prev) => ({ ...prev, [eq.id]: { status: "review", error: null } }));
        toast("?? ????? ??????? ????????", { icon: "?" });
      } else {
        const record = logRes.record;
        todayRef.current.set(eq.id, record);
        markRecorded(eq.id);
        const nv = valuesFromToday(record);
        setValues((prev) => ({ ...prev, [eq.id]: nv }));
        setInitial((prev) => ({ ...prev, [eq.id]: nv }));
        setUi((prev) => ({ ...prev, [eq.id]: { status: "saved", error: null } }));
        scheduleSavedReset(eq.id);
        setEntries((prev) =>
          prev.map((en) =>
            en.equipment.id === eq.id ? { ...en, equipment: nextEquipment, today: record } : en
          )
        );
        toast.success("?? ??? ???????");
      }

      const activePid = projectFilter ? Number(projectFilter) : null;
      const activeSid = sectorFilter ? Number(sectorFilter) : null;
      const movedOut =
        (activePid != null && nextEquipment.projectId !== activePid) ||
        (activeSid != null && nextEquipment.sectorId !== activeSid);
      setEditTarget(null);
      if (movedOut) await loadGrid();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setEditBusy(false);
    }
  };

  // قطاعات المشروع المختار في نافذة الإضافة
  useEffect(() => {
    if (!addTarget) return;
    const pid = addForm.projectId ? Number(addForm.projectId) : undefined;
    listSectors(pid)
      .then(setAddSectors)
      .catch(() => setAddSectors([]));
  }, [addTarget, addForm.projectId]);

  // قطاعات المشروع المختار في نافذة النقل
  useEffect(() => {
    if (!actionTarget || actionMode !== "transfer" || !transferProjectId) {
      setTransferSectors([]);
      return;
    }
    listSectors(Number(transferProjectId))
      .then(setTransferSectors)
      .catch(() => setTransferSectors([]));
  }, [actionTarget, actionMode, transferProjectId]);

  const confirmRemoveFromDate = async () => {
    if (!actionTarget || actionBusy) return;
    const eq = actionTarget.equipment;
    setActionBusy(true);
    try {
      const r = await removeEquipmentFromDate(eq.id, date);
      toast.success(
        `تم إخراج ${eq.code} من المشروع من ${r.fromDate} — حُذف ${r.removedLogs} سجل يومية من هذا اليوم وما بعده`
      );
      setEntries((prev) => prev.filter((e) => e.equipment.id !== eq.id));
      setActionTarget(null);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const confirmTransfer = async () => {
    if (!actionTarget || actionBusy) return;
    if (!transferProjectId) {
      toast.error("اختر المشروع الجديد");
      return;
    }
    setActionBusy(true);
    try {
      const res = await updateEquipment(actionTarget.equipment.id, {
        projectId: Number(transferProjectId),
        sectorId: transferSectorId ? Number(transferSectorId) : null,
      });
      if ("queued" in res) toast("محفوظ محليًا — هيتنفذ عند المزامنة", { icon: "📴" });
      else toast.success("تم نقل المعدة");
      setActionTarget(null);
      await loadGrid();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const submitAddEquipment = async () => {
    if (addBusy) return;
    if (!addForm.code.trim() || !addForm.name.trim()) {
      toast.error("كود واسم المعدة مطلوبان");
      return;
    }
    if (!addForm.projectId) {
      toast.error("اختر المشروع");
      return;
    }
    setAddBusy(true);
    try {
      const projectId = Number(addForm.projectId);
      const sectorId = addForm.sectorId ? Number(addForm.sectorId) : null;
      const meter = addForm.meter.trim() === "" ? null : Number(addForm.meter);
      let equipment;
      let baseline: DayGridEntry["baseline"] = null;

      if (user?.role === "ROOT") {
        const res = await registerEquipment({
          code: addForm.code.trim(),
          name: addForm.name.trim(),
          projectId,
          sectorId,
          trackingMode: addForm.trackingMode,
          meterHours: addForm.trackingMode !== "KM" ? meter : null,
          meterKm: addForm.trackingMode !== "HOURS" ? meter : null,
        });
        if ("queued" in res) {
          toast("اتحفظ محليًا للمزامنة", { icon: "📴" });
          setAddTarget(null);
          return;
        }
        equipment = res.equipment;
        const m =
          addForm.trackingMode === "KM"
            ? res.meterReset?.km ?? null
            : res.meterReset?.hours ?? res.meterReset?.km ?? null;
        if (res.baselineDate && m != null) {
          baseline = { date: res.baselineDate, meter: m, source: "RESET" };
        }
      } else {
        equipment = await createEquipment({
          code: addForm.code.trim(),
          name: addForm.name.trim(),
          projectId,
          sectorId,
          trackingMode: addForm.trackingMode,
        });
      }

      const entry: DayGridEntry = {
        equipment: {
          id: equipment.id,
          code: equipment.code,
          name: equipment.name,
          trackingMode: equipment.trackingMode,
          projectId: equipment.projectId ?? null,
          sectorId: equipment.sectorId ?? null,
          project: equipment.project ?? null,
          sector: equipment.sector ?? null,
        },
        today: null,
        previous: null,
        baseline,
      };
      setEntries((prev) =>
        prev.some((e) => e.equipment.id === entry.equipment.id) ? prev : [entry, ...prev]
      );
      const iv = initialValues(entry);
      setValues((prev) => ({ ...prev, [entry.equipment.id]: iv }));
      setInitial((prev) => ({ ...prev, [entry.equipment.id]: iv }));
      setUi((prev) => ({ ...prev, [entry.equipment.id]: { status: "idle", error: null } }));
      toast.success("تمت إضافة المعدة للشبكة");
      setAddTarget(null);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setAddBusy(false);
    }
  };

  /* ---------- العرض ---------- */

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((en) => {
      const eq = en.equipment;
      return [eq.code, eq.name, eq.project?.name ?? "", eq.sector?.name ?? ""].some((s) =>
        s.toLowerCase().includes(q)
      );
    });
  }, [entries, search]);
  visibleRef.current = visibleEntries;

  const total = entries.length;
  const recordedCount = useMemo(
    () => entries.reduce((n, en) => n + (recorded.has(en.equipment.id) ? 1 : 0), 0),
    [entries, recorded]
  );
  const pendingCount = total - recordedCount;
  const showProject = !projectFilter;
  const showSector = !projectFilter || !sectorFilter;

  const changeDate = (next: string) => {
    if (!next || next === date) return;
    if (!confirmDiscard()) return;
    setDate(next);
    setFiltersDirty(true);
  };
  const changeProjectFilter = (next: string) => {
    if (next === projectFilter) return;
    if (!confirmDiscard()) return;
    setProjectFilter(next);
    setFiltersDirty(true);
  };
  const changeSectorFilter = (next: string) => {
    if (next === sectorFilter) return;
    if (!confirmDiscard()) return;
    setSectorFilter(next);
    setFiltersDirty(true);
  };

  const toolbarLabelCls = "block text-[11px] font-semibold text-slate-500 mb-0.5";
  const toolbarFieldCls =
    "h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] text-slate-700 outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold text-slate-800">تسجيل الساعات</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          سجّل ساعات التشغيل لكل معدة مباشرة في الجدول
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        {/* شريط الأدوات */}
        <div className="p-3 border-b border-slate-200 flex flex-wrap items-end gap-2.5">
          <div>
            <label className={toolbarLabelCls} htmlFor="day-date">
              التاريخ
            </label>
            <input
              id="day-date"
              type="date"
              value={date}
              max={todayLocal()}
              onChange={(e) => changeDate(e.target.value)}
              dir="ltr"
              className={toolbarFieldCls}
            />
          </div>
          <div>
            <label className={toolbarLabelCls} htmlFor="day-project-filter">
              المشروع / الموقع
            </label>
            <select
              id="day-project-filter"
              value={projectFilter}
              onChange={(e) => changeProjectFilter(e.target.value)}
              className={cn(toolbarFieldCls, "max-w-[170px]")}
            >
              <option value="">كل المشاريع</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={toolbarLabelCls} htmlFor="day-sector-filter">
              القطاع
            </label>
            <select
              id="day-sector-filter"
              value={sectorFilter}
              onChange={(e) => changeSectorFilter(e.target.value)}
              className={cn(toolbarFieldCls, "max-w-[160px]")}
            >
              <option value="">كل القطاعات</option>
              {sectors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-w-[180px]">
            <label className={toolbarLabelCls} htmlFor="day-search">
              بحث
            </label>
            <div className="relative">
              <input
                id="day-search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="كود المعدة أو اسمها..."
                className={cn(toolbarFieldCls, "w-full pl-8")}
              />
              <Search
                size={15}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              />
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!confirmDiscard()) return;
              void loadGrid();
            }}
            disabled={gridLoading}
            className="h-9 flex items-center gap-1.5 bg-white border border-primary-300 text-primary-700 hover:bg-primary-50 disabled:opacity-60 rounded-lg px-4 text-[13px] font-bold transition-colors"
          >
            {gridLoading ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
            بحث
          </button>
          <button
            type="button"
            onClick={() => void handleSaveAll()}
            disabled={savingAll}
            className="h-9 flex items-center gap-1.5 bg-primary-700 hover:bg-primary-800 disabled:opacity-60 text-white rounded-lg px-4 text-[13px] font-bold transition-colors"
          >
            {savingAll ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            {progress ? `جاري الحفظ ${progress.done} / ${progress.total}` : "حفظ"}
          </button>
          <button
            type="button"
            onClick={() => {
              setStopNote("");
              setStopOpen(true);
            }}
            className="h-9 flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg px-3 text-[13px] font-semibold transition-colors"
          >
            <CalendarOff size={15} />
            اليوم متوقف
          </button>
        </div>

        {/* شريط الملخص */}
        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-[12px] text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            معدات لم تُسجَّل: <b className="text-amber-700 tabular-nums">{pendingCount}</b>
          </span>
          <span aria-hidden>·</span>
          <span>
            آخر قراءة:{" "}
            <b className="tabular-nums">{lastLogDate ? formatDate(lastLogDate) : "—"}</b>
          </span>
          <span aria-hidden>·</span>
          <span>
            مسجّل اليوم{" "}
            <b className="text-emerald-700 tabular-nums">
              {recordedCount} / {total}
            </b>
          </span>
          {gridLoading && (
            <span className="flex items-center gap-1 text-slate-400">
              <Loader2 size={13} className="animate-spin" /> جاري التحميل...
            </span>
          )}
          {filtersDirty && !gridLoading && (
            <span className="text-amber-700 font-semibold">
              التاريخ أو الفلتر اتغيروا — اضغط «بحث» لتحديث البيانات
            </span>
          )}
        </div>

        {/* شبكة الإدخال */}
        <div
          className="day-grid relative max-h-[calc(100vh-250px)] overflow-auto"
          onKeyDown={handleGridKeyDown}
          onPaste={handleGridPaste}
        >
          <table
            dir="rtl"
            className="w-full text-[12px] border-separate"
            style={{ borderSpacing: 0, minWidth: 1080 }}
          >
            <thead>
              <tr>
                <th
                  className="sticky top-0 z-30 bg-[#f7f9fc] px-1 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]"
                  style={{ insetInlineStart: 0, width: 44, minWidth: 44 }}
                >
                  م
                </th>
                <th
                  className="sticky top-0 z-30 bg-[#f7f9fc] px-1.5 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]"
                  style={{ insetInlineStart: 44, width: 84, minWidth: 84 }}
                >
                  كود المعدة
                </th>
                {showProject && (
                  <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                    المشروع
                  </th>
                )}
                {showSector && (
                  <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                    القطاع
                  </th>
                )}
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  الصلاحية
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  نهاية العداد
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  ساعات التشغيل
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  الديزل (لتر)
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  نوع الإنتاجية
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  عدد الإنتاجية
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  ملاحظات
                </th>
                <th className="sticky top-0 z-20 bg-[#f7f9fc] px-2 py-2 text-[12px] font-bold text-slate-600 text-center whitespace-nowrap border-b border-l border-[#dbe2ec]">
                  إجراء
                </th>
              </tr>
            </thead>
            <tbody>
              {gridLoading && entries.length === 0 && (
                <tr>
                  <td
                    colSpan={10 + (showProject ? 1 : 0) + (showSector ? 1 : 0)}
                    className="py-10 text-center text-slate-400 text-[13px]"
                  >
                    جاري تحميل المعدات...
                  </td>
                </tr>
              )}
              {!gridLoading && entries.length === 0 && (
                <tr>
                  <td
                    colSpan={10 + (showProject ? 1 : 0) + (showSector ? 1 : 0)}
                    className="py-10 text-center text-slate-400 text-[13px]"
                  >
                    لا توجد معدات ضمن النطاق المختار
                  </td>
                </tr>
              )}
              {!gridLoading && entries.length > 0 && visibleEntries.length === 0 && (
                <tr>
                  <td
                    colSpan={10 + (showProject ? 1 : 0) + (showSector ? 1 : 0)}
                    className="py-10 text-center text-slate-400 text-[13px]"
                  >
                    لا توجد نتائج مطابقة للبحث
                  </td>
                </tr>
              )}
              {visibleEntries.map((en, index) => {
                const id = en.equipment.id;
                const v = values[id] ?? EMPTY_VALUES;
                const i = initial[id] ?? v;
                const dirty = !sameValues(v, i);
                const pending = !recorded.has(id);
                const rowUi = ui[id] ?? { status: "idle" as UiStatus, error: null };
                const errs: Partial<Record<CellKey, string>> = dirty || pending
                  ? validateValues(en, v)
                  : {};
                const errKeys = Object.keys(errs) as CellKey[];
                const firstError = errKeys[0] ? (errs[errKeys[0]] ?? "") : "";
                return (
                  <GridRow
                    key={id}
                    entry={en}
                    values={v}
                    ui={rowUi}
                    dirty={dirty}
                    pending={pending}
                    invalidCells={errKeys.join(",")}
                    errorText={firstError}
                    visibleIndex={index}
                    rowNumber={index + 1}
                    showProject={showProject}
                    showSector={showSector}
                    onCellChange={updateCell}
                    onSave={saveRow}
                    onEdit={handleEditRow}
                    onAdd={openAddDialog}
                    onRemove={openRemoveDialog}
                    showEdit={user?.role === "ROOT"}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <datalist id="day-productivity-types">
        {typeOptions.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      {stopOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => !stopping && setStopOpen(false)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-md p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                  <CalendarOff size={18} className="text-red-600" />
                  اليوم متوقف
                </h3>
                <p className="text-[13px] text-slate-500 mt-1">
                  سيتم نسخ بيانات اليوم السابق ({lastLogDate ? formatDate(lastLogDate) : "—"}) إلى{" "}
                  <b>{formatDate(date)}</b> وتسجيلها كمتوقفة — {stopTargets.length} معدة.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStopOpen(false)}
                disabled={stopping}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block text-[13px] font-semibold text-slate-600 mb-1.5" htmlFor="stop-note">
                الملحوظة
              </label>
              <textarea
                id="stop-note"
                value={stopNote}
                onChange={(e) => setStopNote(e.target.value)}
                rows={3}
                autoFocus
                placeholder="مثال: توقف بسبب الأمطار / عطلة رسمية"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500 resize-none"
              />
            </div>

            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={() => setStopOpen(false)}
                disabled={stopping}
                className="rounded-lg border border-slate-300 text-slate-600 px-4 py-2 text-[13px] font-semibold hover:bg-slate-50 disabled:opacity-60"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleStopDay()}
                disabled={stopping}
                className="flex items-center gap-2 rounded-lg bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
              >
                {stopping ? <Loader2 size={15} className="animate-spin" /> : <CalendarOff size={15} />}
                تأكيد توقف اليوم
              </button>
            </div>
          </div>
        </div>
      )}

      {/* نافذة إجراءات الصف: حذف / نقل */}
      {actionTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => !actionBusy && setActionTarget(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                  <Trash2 size={18} className="text-red-600" />
                  حذف أو نقل المعدة
                </h3>
                <p className="text-[13px] text-slate-500 mt-1">
                  <b className="font-mono">{actionTarget.equipment.code}</b> —{" "}
                  {actionTarget.equipment.name}
                  {actionTarget.equipment.project?.name
                    ? ` (${actionTarget.equipment.project.name})`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActionTarget(null)}
                disabled={actionBusy}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            {actionMode === "choice" ? (
              <>
                <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-[12px] text-red-800 leading-relaxed">
                  <b>حذف:</b> تخرج المعدة من المشروع من تاريخ <b>{formatDate(date)}</b>، وتُحذف
                  سجلات اليومية من هذا اليوم وما بعده. سجلات الأيام السابقة تبقى كما هي، والمعدة
                  نفسها لا تُحذف من النظام.
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[12px] text-slate-700 leading-relaxed">
                  <b>نقل:</b> نقل المعدة إلى مشروع/قطاع آخر، مع تسجيل التغيير في سجل الإسناد.
                </div>
                <div className="flex flex-wrap items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setActionTarget(null)}
                    disabled={actionBusy}
                    className="rounded-lg border border-slate-300 text-slate-600 px-4 py-2 text-[13px] font-semibold hover:bg-slate-50 disabled:opacity-60"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    onClick={() => setActionMode("transfer")}
                    disabled={actionBusy}
                    className="rounded-lg border border-primary-300 text-primary-700 px-4 py-2 text-[13px] font-semibold hover:bg-primary-50 disabled:opacity-60"
                  >
                    نقل المعدة…
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmRemoveFromDate()}
                    disabled={actionBusy}
                    className="flex items-center gap-2 rounded-lg bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
                  >
                    {actionBusy ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Trash2 size={15} />
                    )}
                    حذف من هذا اليوم وما بعده
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={toolbarLabelCls}>المشروع الجديد</label>
                    <select
                      value={transferProjectId}
                      onChange={(e) => {
                        setTransferProjectId(e.target.value);
                        setTransferSectorId("");
                      }}
                      className={cn(toolbarFieldCls, "w-full")}
                    >
                      <option value="">اختر المشروع…</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={toolbarLabelCls}>القطاع (اختياري)</label>
                    <select
                      value={transferSectorId}
                      onChange={(e) => setTransferSectorId(e.target.value)}
                      disabled={!transferProjectId}
                      className={cn(toolbarFieldCls, "w-full disabled:bg-slate-100")}
                    >
                      <option value="">بدون قطاع</option>
                      {transferSectors.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex items-center gap-2 justify-end">
                  <button
                    type="button"
                    onClick={() => setActionMode("choice")}
                    disabled={actionBusy}
                    className="rounded-lg border border-slate-300 text-slate-600 px-4 py-2 text-[13px] font-semibold hover:bg-slate-50 disabled:opacity-60"
                  >
                    رجوع
                  </button>
                  <button
                    type="button"
                    onClick={() => void confirmTransfer()}
                    disabled={actionBusy}
                    className="flex items-center gap-2 rounded-lg bg-primary-700 hover:bg-primary-800 text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
                  >
                    {actionBusy ? <Loader2 size={15} className="animate-spin" /> : null}
                    تأكيد النقل
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* نافذة إضافة معدة جديدة */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => !editBusy && setEditTarget(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                  <Pencil size={18} className="text-amber-600" />
                  ????? ?????? / ??? ?????
                </h3>
                <p className="text-[12px] text-slate-500 mt-1">????? ????? ?????? ?????? ??????? ??? ????? ?? ?????.</p>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                disabled={editBusy}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">??? ??????</label>
                <input
                  value={editForm.code}
                  onChange={(e) => setEditForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">??? ??????</label>
                <input
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">???????</label>
                <select
                  value={editForm.projectId}
                  onChange={(e) => setEditForm((f) => ({ ...f, projectId: e.target.value, sectorId: "" }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] bg-white outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">???? ???????</option>
                  {projects.map((p) => (
                    <option key={p.id} value={String(p.id)}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">??????</label>
                <select
                  value={editForm.sectorId}
                  onChange={(e) => setEditForm((f) => ({ ...f, sectorId: e.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] bg-white outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">???? ????</option>
                  {editSectors.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">??? ??????</label>
                <select
                  value={editForm.trackingMode}
                  onChange={(e) => setEditForm((f) => ({ ...f, trackingMode: e.target.value as TrackingMode }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] bg-white outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                >
                  <option value="HOURS">?????</option>
                  <option value="KM">?????????</option>
                  <option value="BOTH">????? + ?????????</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">????????</label>
                <select
                  value={editForm.condition}
                  onChange={(e) => setEditForm((f) => ({ ...f, condition: e.target.value as ConditionValue }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] bg-white outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">???? ??????</option>
                  <option value="GOOD">????</option>
                  <option value="BROKEN">????</option>
                  <option value="STOPPED">?????</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">????? ??????</label>
                <input
                  type="number"
                  value={editForm.endMeter}
                  onChange={(e) => setEditForm((f) => ({ ...f, endMeter: e.target.value }))}
                  disabled={editForm.trackingMode === "KM"}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">????? ???????</label>
                <input
                  type="number"
                  value={editForm.operatingHours}
                  onChange={(e) => setEditForm((f) => ({ ...f, operatingHours: e.target.value }))}
                  disabled={editForm.trackingMode === "KM"}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">?????? (???)</label>
                <input
                  type="number"
                  value={editForm.diesel}
                  onChange={(e) => setEditForm((f) => ({ ...f, diesel: e.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">??? ?????????</label>
                <input
                  list="day-productivity-types"
                  value={editForm.productivityType}
                  onChange={(e) => setEditForm((f) => ({ ...f, productivityType: e.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">??? ?????????</label>
                <input
                  type="number"
                  value={editForm.productivityCount}
                  onChange={(e) => setEditForm((f) => ({ ...f, productivityCount: e.target.value }))}
                  className="w-full h-9 rounded-lg border border-slate-300 px-2.5 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[12px] font-semibold text-slate-600 mb-1">???????</label>
                <textarea
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                  rows={3}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500 resize-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                disabled={editBusy}
                className="rounded-lg border border-slate-300 text-slate-600 px-4 py-2 text-[13px] font-semibold hover:bg-slate-50 disabled:opacity-60"
              >
                ?????
              </button>
              <button
                type="button"
                onClick={() => void handleEditSave()}
                disabled={editBusy}
                className="flex items-center gap-2 rounded-lg bg-primary-700 hover:bg-primary-800 text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
              >
                {editBusy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                ??? ???????
              </button>
            </div>
          </div>
        </div>
      )}

      {addTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => !addBusy && setAddTarget(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
                <Plus size={18} className="text-primary-700" />
                إضافة معدة جديدة
              </h3>
              <button
                type="button"
                onClick={() => setAddTarget(null)}
                disabled={addBusy}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={toolbarLabelCls}>كود المعدة</label>
                <input
                  value={addForm.code}
                  onChange={(e) => setAddForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  className={cn(toolbarFieldCls, "w-full uppercase")}
                  placeholder="مثال: GR21"
                />
              </div>
              <div>
                <label className={toolbarLabelCls}>اسم المعدة</label>
                <input
                  value={addForm.name}
                  onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                  className={cn(toolbarFieldCls, "w-full")}
                  placeholder="مثال: لودر"
                />
              </div>
              <div>
                <label className={toolbarLabelCls}>المشروع</label>
                <select
                  value={addForm.projectId}
                  onChange={(e) =>
                    setAddForm((f) => ({ ...f, projectId: e.target.value, sectorId: "" }))
                  }
                  className={cn(toolbarFieldCls, "w-full")}
                >
                  <option value="">اختر المشروع…</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={toolbarLabelCls}>القطاع (اختياري)</label>
                <select
                  value={addForm.sectorId}
                  onChange={(e) => setAddForm((f) => ({ ...f, sectorId: e.target.value }))}
                  disabled={!addForm.projectId}
                  className={cn(toolbarFieldCls, "w-full disabled:bg-slate-100")}
                >
                  <option value="">بدون قطاع</option>
                  {addSectors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={toolbarLabelCls}>وضع التتبع</label>
                <select
                  value={addForm.trackingMode}
                  onChange={(e) =>
                    setAddForm((f) => ({ ...f, trackingMode: e.target.value as TrackingMode }))
                  }
                  className={cn(toolbarFieldCls, "w-full")}
                >
                  <option value="BOTH">ساعات وكيلومترات</option>
                  <option value="HOURS">ساعات فقط</option>
                  <option value="KM">كيلومترات فقط</option>
                </select>
              </div>
              <div>
                <label className={toolbarLabelCls}>قراءة العداد (اختياري)</label>
                <input
                  type="number"
                  step="any"
                  dir="ltr"
                  value={addForm.meter}
                  onChange={(e) => setAddForm((f) => ({ ...f, meter: e.target.value }))}
                  disabled={user?.role !== "ROOT"}
                  title={user?.role !== "ROOT" ? "إدخال قراءة العداد متاح لـ ROOT فقط" : ""}
                  className={cn(toolbarFieldCls, "w-full tabular-nums disabled:bg-slate-100")}
                  placeholder="0"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              تسجيل المعدة وقراءة العداد متاحان لـ ROOT؛ باقي المستخدمين يضيفون المعدة بدون قراءة
              عداد. المشروع والقطاع المعروضان هما موقع الصف اللي ضغطت عليه.
            </p>
            <div className="flex items-center gap-2 justify-end">
              <button
                type="button"
                onClick={() => setAddTarget(null)}
                disabled={addBusy}
                className="rounded-lg border border-slate-300 text-slate-600 px-4 py-2 text-[13px] font-semibold hover:bg-slate-50 disabled:opacity-60"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void submitAddEquipment()}
                disabled={addBusy}
                className="flex items-center gap-2 rounded-lg bg-primary-700 hover:bg-primary-800 text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-60"
              >
                {addBusy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
                إضافة المعدة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
