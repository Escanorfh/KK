"use client";

import { useEffect, useMemo, useRef, useState, FormEvent, KeyboardEvent, ReactNode } from "react";
import { apiFetch, getErrorMessage, ApiError } from "@/lib/api";
import type { ReferenceData, Permit } from "@/lib/types";
import { readCachedTextValues, writeCachedTextValues, clearCachedTextValues, type PermitTextValues } from "@/lib/text-cache";
import { Button, Alert, Card, CardBody } from "./ui";

type ItemRow = { itemName: string; quantity: string; unitId: string; unitText: string; notes: string };

const emptyItem = (): ItemRow => ({ itemName: "", quantity: "", unitId: "", unitText: "", notes: "" });

const isBlankItem = (it: ItemRow) =>
  !it.itemName.trim() && !it.quantity.trim() && !it.unitId && !it.unitText.trim() && !it.notes.trim();

const inputCls =
  "w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-slate-500 focus:ring-1 focus:ring-slate-400";

const cellInputCls =
  "w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-sm outline-none focus:border-slate-500 focus:ring-1 focus:ring-slate-300";

interface Props {
  mode: "create" | "edit";
  initialPermit?: Permit;
  onSaved?: (permit: Permit) => void;
}

function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-0.5 block text-xs font-medium text-slate-600">
        {label}
        {required ? " *" : ""}
      </span>
      {children}
    </label>
  );
}

export function PermitForm({ mode, initialPermit, onSaved }: Props) {
  const [refs, setRefs] = useState<{ projects: ReferenceData[]; units: ReferenceData[] } | null>(null);
  const [loadingRefs, setLoadingRefs] = useState(true);
  const [textValues, setTextValues] = useState<PermitTextValues>({ requestingEntities: [], sectors: [] });
  const [error, setError] = useState<string | null>(null);
  const [errorType, setErrorType] = useState<"validation" | "server" | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [permitNumber, setPermitNumber] = useState(initialPermit?.permit_number ?? "");
  const [permitDate, setPermitDate] = useState(initialPermit?.permit_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10));
  const [projectId, setProjectId] = useState(initialPermit?.project_id ?? "");
  const [projectQuery, setProjectQuery] = useState(initialPermit?.project_name ?? "");
  const [sectorText, setSectorText] = useState(initialPermit?.sector_text ?? initialPermit?.sector_name ?? "");
  const [requestingEntityText, setRequestingEntityText] = useState(
    initialPermit?.requesting_entity_text ?? initialPermit?.requesting_entity_name ?? "",
  );
  const [notes, setNotes] = useState(initialPermit?.notes ?? "");
  const [items, setItems] = useState<ItemRow[]>(
    initialPermit?.items?.length
      ? initialPermit.items.map((i) => ({
          itemName: i.item_name,
          quantity: i.quantity == null ? "" : String(i.quantity),
          unitId: i.unit_id ?? "",
          unitText: i.unit_text ?? "",
          notes: i.notes ?? "",
        }))
      : [emptyItem(), emptyItem()],
  );

  const permitNumberRef = useRef<HTMLInputElement>(null);
  const firstItemRef = useRef<HTMLInputElement>(null);
  const projectBoxRef = useRef<HTMLDivElement>(null);
  const [showProjectSuggestions, setShowProjectSuggestions] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [projects, units] = await Promise.all([
          apiFetch<{ data: ReferenceData[] }>("/api/reference-data/projects"),
          apiFetch<{ data: ReferenceData[] }>("/api/reference-data/units"),
        ]);
        setRefs({ projects: projects.data, units: units.data });
      } catch (err) {
        setError(getErrorMessage(err));
        setErrorType("server");
      } finally {
        setLoadingRefs(false);
      }
    })();
  }, []);

  // Load the text-value suggestions from the fast cache first. Only call the
  // API when the cache is missing/expired, so opening the page does not repeat
  // the same DISTINCT queries on every navigation.
  useEffect(() => {
    const cached = readCachedTextValues();
    if (cached) { setTextValues(cached); return; }
    void (async () => {
      try {
        const res = await apiFetch<{ data: PermitTextValues }>("/api/permits/text-values");
        setTextValues(res.data);
        writeCachedTextValues(res.data);
      } catch {
        // Suggestions are optional; the fields stay usable as plain text.
      }
    })();
  }, []);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!projectBoxRef.current?.contains(e.target as Node)) setShowProjectSuggestions(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const filteredProjects = useMemo(() => {
    const q = projectQuery.trim().toLowerCase();
    const list = refs?.projects ?? [];
    if (!q) return list.slice(0, 20);
    return list.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 20);
  }, [refs, projectQuery]);

  function setItem(idx: number, patch: Partial<ItemRow>) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }
  function addItem() {
    setItems((prev) => [...prev, emptyItem()]);
  }
  function removeItem(idx: number) {
    setItems((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  }

  function onPermitNumberKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      firstItemRef.current?.focus();
    }
  }

  function onFormKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  function validate(): string | null {
    if (!permitNumber.trim()) return "رقم الإذن مطلوب";
    if (!permitDate) return "تاريخ الإذن مطلوب";
    if (!projectId) return "يجب اختيار المشروع";
    if (!requestingEntityText.trim()) return "جهة الطلب مطلوبة";
    const filled = items.filter((it) => !isBlankItem(it));
    if (filled.length < 1) return "يجب إضافة صنف واحد على الأقل";
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || isBlankItem(it)) continue;
      if (!it.itemName.trim()) return `اسم الصنف مطلوب في السطر ${i + 1}`;
      if (it.quantity.trim() !== "" && Number.isNaN(Number(it.quantity))) return `الكمية غير صالحة في السطر ${i + 1}`;
    }
    return null;
  }

  async function refreshTextValues() {
    clearCachedTextValues();
    try {
      const res = await apiFetch<{ data: PermitTextValues }>("/api/permits/text-values");
      setTextValues(res.data);
      writeCachedTextValues(res.data);
    } catch {
      setTextValues({ requestingEntities: [], sectors: [] });
    }
  }

  async function submit() {
    if (saving) return;
    setError(null);
    setSuccess(null);
    setErrorType(null);
    const v = validate();
    if (v) {
      setError(v);
      setErrorType("validation");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        permitNumber: permitNumber.trim(),
        permitDate,
        projectId,
        sectorText: sectorText.trim() || null,
        requestingEntityText: requestingEntityText.trim(),
        notes: notes.trim() || null,
        items: items.filter((it) => !isBlankItem(it)).map((it) => ({
          itemName: it.itemName.trim(),
          quantity: it.quantity.trim() === "" ? null : Number(it.quantity),
          unitId: it.unitId || null,
          unitText: it.unitText.trim() || null,
          notes: it.notes.trim() || null,
        })),
        ...(mode === "edit" && initialPermit ? { version: initialPermit.version } : {}),
      };
      const url = mode === "create" ? "/api/permits" : `/api/permits/${initialPermit!.id}`;
      const method = mode === "create" ? "POST" : "PUT";
      const res = await apiFetch<{ data: Permit }>(url, { method, body: JSON.stringify(payload) });
      const desktop = typeof window !== "undefined" && Boolean((window as any).desktop?.isDesktop);
      setSuccess(
        mode === "create"
          ? desktop
            ? "تم حفظ الإذن محليًا وسيتم مزامنته عند توفر الاتصال"
            : "تم حفظ إذن الصرف بنجاح"
          : desktop
            ? "تم حفظ التعديل محليًا وسيتم مزامنته عند توفر الاتصال"
            : "تم تحديث إذن الصرف بنجاح",
      );
      // Any mutation invalidates the suggestion cache so the next open cannot
      // show values that were just edited or deleted.
      await refreshTextValues();
      if (mode === "create") {
        setPermitNumber("");
        setItems([emptyItem(), emptyItem()]);
        setTimeout(() => permitNumberRef.current?.focus(), 0);
      }
      onSaved?.(res.data);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrorType(err.status >= 400 && err.status < 500 ? "validation" : "server");
      } else {
        setError(getErrorMessage(err));
        setErrorType("server");
      }
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit();
  }

  if (loadingRefs) return <div className="text-slate-600">جارٍ تحميل البيانات المرجعية...</div>;

  return (
    <form onSubmit={onSubmit} onKeyDown={onFormKeyDown} className="space-y-2">
      {error && <Alert type="error" message={`${errorType === "validation" ? "خطأ تحقق: " : "خطأ نظام/شبكة: "}${error}`} />}
      {success && <Alert type="success" message={success} />}

      <Card>
        <CardBody className="p-2 sm:p-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <Field label="رقم الإذن" required>
              <input
                ref={permitNumberRef}
                value={permitNumber}
                onChange={(e) => setPermitNumber(e.target.value)}
                onKeyDown={onPermitNumberKeyDown}
                className={inputCls}
                placeholder="رقم الإذن"
                required
              />
            </Field>
            <Field label="التاريخ" required>
              <input type="date" value={permitDate} onChange={(e) => setPermitDate(e.target.value)} className={inputCls} required />
            </Field>

            <div className="relative" ref={projectBoxRef}>
              <Field label="المشروع" required>
                <input
                  value={projectQuery}
                  onChange={(e) => {
                    setProjectQuery(e.target.value);
                    setProjectId("");
                    setShowProjectSuggestions(true);
                  }}
                  onFocus={() => setShowProjectSuggestions(true)}
                  className={inputCls}
                  placeholder="اختر المشروع"
                  required
                />
              </Field>
              {showProjectSuggestions && filteredProjects.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-slate-200 bg-white shadow">
                  {filteredProjects.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className="block w-full px-2 py-1.5 text-right text-sm hover:bg-slate-100"
                      onClick={() => {
                        setProjectId(p.id);
                        setProjectQuery(p.name);
                        setShowProjectSuggestions(false);
                      }}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
              {projectQuery && !projectId && <span className="mt-0.5 block text-[11px] text-amber-700">اختر مشروعًا من القائمة</span>}
            </div>

            <Field label="القطاع">
              <input
                list="sector-options"
                value={sectorText}
                onChange={(e) => setSectorText(e.target.value)}
                className={inputCls}
                placeholder="اكتب القطاع"
              />
            </Field>

            <Field label="جهة الطلب" required>
              <input
                list="requesting-entity-options"
                value={requestingEntityText}
                onChange={(e) => setRequestingEntityText(e.target.value)}
                className={inputCls}
                placeholder="اكتب جهة الطلب"
                required
              />
            </Field>

            <Field label="ملاحظات">
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} placeholder="ملاحظات الإذن" />
            </Field>
          </div>

          <datalist id="sector-options">
            {textValues.sectors.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <datalist id="requesting-entity-options">
            {textValues.requestingEntities.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th className="w-10 border border-slate-300 px-2 py-1.5 text-center font-semibold">#</th>
                  <th className="border border-slate-300 px-2 py-1.5 text-right font-semibold">اسم الصنف *</th>
                  <th className="w-40 border border-slate-300 px-2 py-1.5 text-right font-semibold">الوحدة</th>
                  <th className="w-28 border border-slate-300 px-2 py-1.5 text-right font-semibold">الكمية</th>
                  <th className="w-56 border border-slate-300 px-2 py-1.5 text-right font-semibold">ملاحظات</th>
                  <th className="w-20 border border-slate-300 px-2 py-1.5 text-center font-semibold">حذف</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx} className="bg-white">
                    <td className="border border-slate-300 px-2 py-0.5 text-center text-xs text-slate-500">{idx + 1}</td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        ref={idx === 0 ? firstItemRef : undefined}
                        value={item.itemName}
                        onChange={(e) => setItem(idx, { itemName: e.target.value })}
                        className={cellInputCls}
                        placeholder="اسم الصنف"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <select
                        value={item.unitId}
                        onChange={(e) => setItem(idx, { unitId: e.target.value })}
                        className={cellInputCls}
                      >
                        <option value="">—</option>
                        {(refs?.units ?? []).map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={item.quantity}
                        onChange={(e) => setItem(idx, { quantity: e.target.value })}
                        className={cellInputCls}
                        placeholder="الكمية"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        tabIndex={-1}
                        value={item.notes}
                        onChange={(e) => setItem(idx, { notes: e.target.value })}
                        className={cellInputCls}
                        placeholder="ملاحظات"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5 text-center">
                      <Button
                        type="button"
                        variant="ghost"
                        className="px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                        onClick={() => removeItem(idx)}
                        disabled={items.length <= 1}
                      >
                        حذف
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="submit" variant="success" disabled={saving} className="px-6">
              {saving ? "جارٍ الحفظ..." : mode === "create" ? "حفظ" : "حفظ التعديلات"}
            </Button>
            <Button type="button" variant="success" onClick={addItem}>
              + إضافة صنف
            </Button>
            <span className="text-xs text-slate-500">Shift+Enter للحفظ السريع</span>
          </div>
        </CardBody>
      </Card>
    </form>
  );
}
