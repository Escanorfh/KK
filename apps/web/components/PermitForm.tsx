"use client";

import { useEffect, useMemo, useRef, useState, FormEvent, KeyboardEvent } from "react";
import { apiFetch, getErrorMessage, ApiError } from "@/lib/api";
import type { ReferenceData, Permit } from "@/lib/types";
import { Button, Input, Select, Textarea, Alert, Card, CardBody } from "./ui";

type ItemRow = { itemName: string; quantity: string; unitId: string; unitText: string; notes: string };

const emptyItem = (): ItemRow => ({ itemName: "", quantity: "", unitId: "", unitText: "", notes: "" });

interface Props {
  mode: "create" | "edit";
  initialPermit?: Permit;
  onSaved?: (permit: Permit) => void;
}

export function PermitForm({ mode, initialPermit, onSaved }: Props) {
  const [refs, setRefs] = useState<{ projects: ReferenceData[]; sectors: ReferenceData[]; entities: ReferenceData[]; units: ReferenceData[] } | null>(null);
  const [loadingRefs, setLoadingRefs] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorType, setErrorType] = useState<"validation" | "server" | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [permitNumber, setPermitNumber] = useState(initialPermit?.permit_number ?? "");
  const [permitDate, setPermitDate] = useState(initialPermit?.permit_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10));
  const [projectId, setProjectId] = useState(initialPermit?.project_id ?? "");
  const [projectQuery, setProjectQuery] = useState(initialPermit?.project_name ?? "");
  const [sectorId, setSectorId] = useState(initialPermit?.sector_id ?? "");
  const [requestingEntityId, setRequestingEntityId] = useState(initialPermit?.requesting_entity_id ?? "");
  const [notes, setNotes] = useState(initialPermit?.notes ?? "");
  const [items, setItems] = useState<ItemRow[]>(
    initialPermit?.items?.length
      ? initialPermit.items.map((i) => ({ itemName: i.item_name, quantity: i.quantity == null ? "" : String(i.quantity), unitId: i.unit_id ?? "", unitText: i.unit_text ?? "", notes: i.notes ?? "" }))
      : [emptyItem(), emptyItem()]
  );

  const permitNumberRef = useRef<HTMLInputElement>(null);
  const firstItemRef = useRef<HTMLInputElement>(null);
  const projectBoxRef = useRef<HTMLDivElement>(null);
  const [showProjectSuggestions, setShowProjectSuggestions] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [projects, sectors, entities, units] = await Promise.all([
          apiFetch<{ data: ReferenceData[] }>("/api/reference-data/projects"),
          apiFetch<{ data: ReferenceData[] }>("/api/reference-data/sectors"),
          apiFetch<{ data: ReferenceData[] }>("/api/reference-data/requesting-entities"),
          apiFetch<{ data: ReferenceData[] }>("/api/reference-data/units"),
        ]);
        setRefs({ projects: projects.data, sectors: sectors.data, entities: entities.data, units: units.data });
        if (mode === "create" && !initialPermit) {
          const defaultEntity = entities.data.find((e) => e.is_default) || entities.data.find((e) => e.name === "ورشة الموقع");
          if (defaultEntity && !requestingEntityId) setRequestingEntityId(defaultEntity.id);
        }
      } catch (err) {
        setError(getErrorMessage(err));
        setErrorType("server");
      } finally {
        setLoadingRefs(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    setItems((prev) => prev.map((it, i) => i === idx ? { ...it, ...patch } : it));
  }
  function addItem() { setItems((prev) => [...prev, emptyItem()]); }
  function removeItem(idx: number) {
    setItems((prev) => prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx));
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
    if (!requestingEntityId) return "يجب اختيار جهة الطلب";
    if (items.length < 1) return "يجب إضافة صنف واحد على الأقل";
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      if (!it.itemName.trim()) return `اسم الصنف مطلوب في السطر ${i + 1}`;
      if (it.quantity.trim() !== "" && Number.isNaN(Number(it.quantity))) return `الكمية غير صالحة في السطر ${i + 1}`;
    }
    return null;
  }

  async function submit() {
    if (saving) return;
    setError(null); setSuccess(null); setErrorType(null);
    const v = validate();
    if (v) { setError(v); setErrorType("validation"); return; }
    setSaving(true);
    try {
      const payload = {
        permitNumber: permitNumber.trim(),
        permitDate,
        projectId,
        sectorId: sectorId || null,
        requestingEntityId,
        notes: notes.trim() || null,
        items: items.map((it) => ({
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
      setSuccess(mode === "create"
        ? (desktop ? "تم حفظ الإذن محليًا وسيتم مزامنته عند توفر الاتصال" : "تم حفظ إذن الصرف بنجاح")
        : (desktop ? "تم حفظ التعديل محليًا وسيتم مزامنته عند توفر الاتصال" : "تم تحديث إذن الصرف بنجاح"));
      if (mode === "create") {
        setPermitNumber("");
        setItems([emptyItem(), emptyItem()]);
        // Persist project suggestions, date, sector. Project selection kept? project autocomplete suggestions persist - keep projectQuery/projectId.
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

  function onSubmit(e: FormEvent) { e.preventDefault(); void submit(); }

  if (loadingRefs) return <div className="text-slate-600">جارٍ تحميل البيانات المرجعية...</div>;

  return (
    <form onSubmit={onSubmit} onKeyDown={onFormKeyDown} className="space-y-4">
      {error && <Alert type="error" message={`${errorType === "validation" ? "خطأ تحقق: " : "خطأ نظام/شبكة: "}${error}`} />}
      {success && <Alert type="success" message={success} />}

      <Card>
        <CardBody>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Input label="رقم الإذن الورقي *" ref={permitNumberRef} value={permitNumber} onChange={(e) => setPermitNumber(e.target.value)} onKeyDown={onPermitNumberKeyDown} required />
            <Input label="تاريخ الإذن *" type="date" value={permitDate} onChange={(e) => setPermitDate(e.target.value)} required />

            <div className="relative" ref={projectBoxRef}>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">المشروع *</span>
                <input
                  value={projectQuery}
                  onChange={(e) => { setProjectQuery(e.target.value); setProjectId(""); setShowProjectSuggestions(true); }}
                  onFocus={() => setShowProjectSuggestions(true)}
                  className="w-full rounded border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-slate-400"
                  placeholder="ابحث عن مشروع..."
                  required
                />
              </label>
              {showProjectSuggestions && filteredProjects.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-slate-200 bg-white shadow">
                  {filteredProjects.map((p) => (
                    <button type="button" key={p.id} className="block w-full px-3 py-2 text-right text-sm hover:bg-slate-100"
                      onClick={() => { setProjectId(p.id); setProjectQuery(p.name); setShowProjectSuggestions(false); }}>
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
              {projectQuery && !projectId && <span className="mt-1 block text-xs text-amber-700">اختر مشروعًا من القائمة</span>}
            </div>

            <Select label="القطاع" value={sectorId} onChange={(e) => setSectorId(e.target.value)}>
              <option value="">— بدون قطاع —</option>
              {(refs?.sectors ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>

            <Select label="جهة الطلب *" value={requestingEntityId} onChange={(e) => setRequestingEntityId(e.target.value)} required>
              <option value="">اختر جهة الطلب</option>
              {(refs?.entities ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </Select>
          </div>

          <div className="mt-4">
            <Textarea label="ملاحظات عامة (لا تُضمن في تنقل Tab)" value={notes} onChange={(e) => setNotes(e.target.value)} tabIndex={-1} rows={3} />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody>
          <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
            <h2 className="text-lg font-semibold">أصناف الإذن</h2>
            <Button type="button" variant="secondary" onClick={addItem}>إضافة صنف</Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-1 text-right w-10">#</th>
                  <th className="py-2 px-1 text-right">اسم الصنف *</th>
                  <th className="py-2 px-1 text-right w-28">الكمية</th>
                  <th className="py-2 px-1 text-right w-44">الوحدة</th>
                  <th className="py-2 px-1 text-right w-56">ملاحظات (تُتخطى في Tab)</th>
                  <th className="py-2 px-1 text-right w-24">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx} className="border-b border-slate-100 align-top">
                    <td className="py-2 px-1 text-slate-500">{idx + 1}</td>
                    <td className="py-2 px-1">
                      <input ref={idx === 0 ? firstItemRef : undefined} value={item.itemName} onChange={(e) => setItem(idx, { itemName: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 outline-none focus:ring-2 focus:ring-slate-400" required />
                    </td>
                    <td className="py-2 px-1">
                      <input type="number" step="any" min="0" value={item.quantity} onChange={(e) => setItem(idx, { quantity: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 outline-none focus:ring-2 focus:ring-slate-400" />
                    </td>
                    <td className="py-2 px-1">
                      <select value={item.unitId} onChange={(e) => setItem(idx, { unitId: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 outline-none focus:ring-2 focus:ring-slate-400">
                        <option value="">—</option>
                        {(refs?.units ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    </td>
                    <td className="py-2 px-1">
                      <input tabIndex={-1} value={item.notes} onChange={(e) => setItem(idx, { notes: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1.5 outline-none focus:ring-2 focus:ring-slate-400" />
                    </td>
                    <td className="py-2 px-1">
                      <Button type="button" variant="ghost" onClick={() => removeItem(idx)} disabled={items.length <= 1}>حذف</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <div className="flex gap-3 flex-wrap">
        <Button type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : mode === "create" ? "حفظ الإذن (Shift+Enter)" : "حفظ التعديلات"}</Button>
      </div>
    </form>
  );
}