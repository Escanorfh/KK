"use client";

import { useEffect, useRef, useState, FormEvent, KeyboardEvent, ReactNode } from "react";
import { apiFetch, getErrorMessage, ApiError } from "@/lib/api";
import type { Permit } from "@/lib/types";
import { readCachedTextValues, writeCachedTextValues, clearCachedTextValues, emptyPermitTextValues, type PermitTextValues } from "@/lib/text-cache";
import { Button, Alert, Card, CardBody } from "./ui";

type ItemRow = {
  itemName: string;
  itemCode: string;
  quantity: string;
  unitText: string;
  equipmentCode: string;
  notes: string;
};

const emptyItem = (): ItemRow => ({
  itemName: "",
  itemCode: "",
  quantity: "",
  unitText: "",
  equipmentCode: "",
  notes: "",
});

const isBlankItem = (it: ItemRow) =>
  !it.itemName.trim() && !it.quantity.trim() && !it.unitText.trim() && !it.notes.trim();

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

function SectionHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-700 px-4 py-2 text-white">
      <h2 className="text-sm font-semibold">{title}</h2>
      {actions}
    </div>
  );
}

export function PermitForm({ mode, initialPermit, onSaved }: Props) {
  const requestingEntityDefault = "ورشة الموقع";
  const [textValues, setTextValues] = useState<PermitTextValues>(emptyPermitTextValues());
  const [requestingEntitySession, setRequestingEntitySession] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorType, setErrorType] = useState<"validation" | "server" | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [permitNumber, setPermitNumber] = useState(initialPermit?.permit_number ?? "");
  const [permitDate, setPermitDate] = useState(initialPermit?.permit_date?.slice(0, 10) ?? new Date().toISOString().slice(0, 10));
  const [projectText, setProjectText] = useState(initialPermit?.project_text ?? initialPermit?.project_name ?? "");
  const [sectorText, setSectorText] = useState(initialPermit?.sector_text ?? initialPermit?.sector_name ?? "");
  const [requestingEntityText, setRequestingEntityText] = useState(
    // Initialize to default on new session; preserve changed value within session
    (initialPermit?.requesting_entity_text ?? initialPermit?.requesting_entity_name ?? requestingEntitySession ?? requestingEntityDefault)
  );
  const [notes, setNotes] = useState(initialPermit?.notes ?? "");
  const [items, setItems] = useState<ItemRow[]>(
    initialPermit?.items?.length
      ? initialPermit.items.map((i) => ({
          itemName: i.item_name,
        itemCode: i.item_code ?? "",
        equipmentCode: i.equipment_code ?? "",
        quantity: typeof i.quantity === "number" ? String(i.quantity) : "",
                    unitText: i.unit_text ?? "",
                    notes: i.notes ?? "",
        }))
      : [emptyItem(), emptyItem()],
  );

  const permitNumberRef = useRef<HTMLInputElement>(null);
  const firstItemRef = useRef<HTMLInputElement>(null);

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

  // Initialize requesting entity: default to "ورشة الموقع" on new session,
  // preserve changed value within the same session.
  useEffect(() => {
    // If we have no initial permit and no session value, use the default.
    if (!initialPermit && !requestingEntitySession) {
      setRequestingEntitySession(requestingEntityDefault);
    }
  }, [initialPermit, requestingEntitySession, requestingEntityDefault]);

  // Dynamic item rows: when focusing the second row, auto-create a third row.
  // Maintain exactly one final empty row for the next item.
  useEffect(() => {
    if (items.length >= 2 && firstItemRef.current) {
      // Check if we're currently focused on the second row
      const secondInput = document.activeElement;
      if (secondInput && secondInput.closest('tr')?.rowIndex === 1) {
        // Create third row if not exists, maintaining one empty row at end
        setItems((prev) => {
          if (prev.length === 2) {
            return [...prev, emptyItem()];
          }
          return prev;
        });
      }
    }
  }, [items, firstItemRef]);

  function addItem() {
    setItems((prev) => {
      // Always maintain exactly 2 data rows + 1 empty row at end.
      // If currently 2 data rows, add one more (making 3 = 2 data + 1 empty).
      // If currently 3 (2 data + 1 empty), replace the empty with fresh empty.
      if (prev.length === 2) {
        return [...prev, emptyItem()];
      }
      // If 3 or more, reset to 2 data + 1 empty
      if (prev.length >= 3) {
        return [emptyItem(), emptyItem(), emptyItem()];
      }
      return prev;
    });
  }
  function removeItem(idx: number) {
    setItems((prev) => (prev.length <= 2 ? prev : prev.filter((_, i) => i !== idx)));
  }

  function setItem(idx: number, patch: Partial<ItemRow>) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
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
    if (!projectText.trim()) return "المشروع مطلوب";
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
      setTextValues(emptyPermitTextValues());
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
      // Preserve requesting entity within session: if user changed it, keep it;
      // otherwise fall back to the default for the next permit in this session.
      const stabilizedRequestingEntity = requestingEntityText.trim() || requestingEntityDefault;
      const payload = {
        permitNumber: permitNumber.trim(),
        permitDate,
        projectId: null,
        projectText: projectText.trim() || null,
        sectorText: sectorText.trim() || null,
        requestingEntityText: stabilizedRequestingEntity,
        notes: notes.trim() || null,
        items: items.filter((it) => !isBlankItem(it)).map((it) => ({
          itemName: it.itemName.trim(),
          itemCode: it.itemCode.trim() || null,
          equipmentCode: it.equipmentCode.trim() || null,
          quantity: it.quantity.trim() === "" ? null : Number(it.quantity),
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

  const filledItems = items.filter((it) => !isBlankItem(it));
  const totalQuantity = filledItems.reduce((sum, it) => sum + (it.quantity.trim() === "" ? 0 : Number(it.quantity) || 0), 0);

  return (
    <form onSubmit={onSubmit} onKeyDown={onFormKeyDown} className="space-y-4">
      {error && <Alert type="error" message={`${errorType === "validation" ? "خطأ تحقق: " : "خطأ نظام/شبكة: "}${error}`} />}
      {success && <Alert type="success" message={success} />}

      <Card className="overflow-hidden">
        <SectionHeader title="بيانات الإذن" />
        <CardBody>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
            <Field label="المشروع" required>
              <input
                value={projectText}
                onChange={(e) => setProjectText(e.target.value)}
                className={inputCls}
                list="project-options"
                placeholder="اكتب اسم المشروع"
                required
              />
            </Field>

            <Field label="التاريخ" required>
              <input type="date" value={permitDate} onChange={(e) => setPermitDate(e.target.value)} className={inputCls} required />
            </Field>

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
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className={inputCls}
                list="permit-notes-options"
                placeholder="ملاحظات الإذن"
                autoComplete="off"
              />
            </Field>
          </div>

          <datalist id="project-options">
            {textValues.projects.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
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
          <datalist id="item-name-options">
            {textValues.itemNames.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <datalist id="unit-options">
            {textValues.units.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <datalist id="item-code-options">
            {textValues.itemCodes.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <datalist id="equipment-code-options">
            {textValues.equipmentCodes.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <datalist id="item-notes-options">
            {textValues.itemNotes.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
          <datalist id="permit-notes-options">
            {textValues.permitNotes.map((value) => (
              <option key={value} value={value} />
            ))}
          </datalist>
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <SectionHeader
          title="الأصناف المطلوبة"
          actions={
            <Button type="button" variant="success" onClick={addItem}>
              + إضافة صنف
            </Button>
          }
        />
        <div className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] border-collapse text-sm">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th className="w-10 border border-slate-300 px-2 py-1.5 text-center font-semibold">#</th>
                  <th className="border border-slate-300 px-2 py-1.5 text-right font-semibold">اسم الصنف *</th>
                  <th className="w-32 border border-slate-300 px-2 py-1.5 text-right font-semibold">كود الصنف</th>
                  <th className="w-40 border border-slate-300 px-2 py-1.5 text-right font-semibold">الوحدة</th>
                  <th className="w-36 border border-slate-300 px-2 py-1.5 text-right font-semibold">الكمية المصرفة</th>
                  <th className="w-40 border border-slate-300 px-2 py-1.5 text-right font-semibold">كود المعدة</th>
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
                        list="item-name-options"
                        autoComplete="off"
                        placeholder="اسم الصنف"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        value={item.itemCode}
                        onChange={(e) => setItem(idx, { itemCode: e.target.value })}
                        className={cellInputCls}
                        list="item-code-options"
                        autoComplete="off"
                        placeholder="كود الصنف"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        value={item.unitText}
                        onChange={(e) => setItem(idx, { unitText: e.target.value })}
                        className={cellInputCls}
                        list="unit-options"
                        autoComplete="off"
                        placeholder="الوحدة"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={item.quantity}
                        onChange={(e) => setItem(idx, { quantity: e.target.value })}
                        className={cellInputCls}
                        placeholder="الكمية المصرفة"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        value={item.equipmentCode}
                        onChange={(e) => setItem(idx, { equipmentCode: e.target.value })}
                        className={cellInputCls}
                        list="equipment-code-options"
                        autoComplete="off"
                        placeholder="كود المعدة"
                      />
                    </td>
                    <td className="border border-slate-300 p-0.5">
                      <input
                        tabIndex={-1}
                        value={item.notes}
                        onChange={(e) => setItem(idx, { notes: e.target.value })}
                        className={cellInputCls}
                        list="item-notes-options"
                        autoComplete="off"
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
                        <svg className="ml-1 h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                          <path fillRule="evenodd" d="M8 3a1 1 0 00-1 1v1H4.5A1.5 1.5 0 003 5.5v9A1.5 1.5 0 004.5 16h11a1.5 1.5 0 001.5-1.5v-9A1.5 1.5 0 0015.5 4H10V4a1 1 0 00-1-1zM7 6v8h2V6H7zm4 0v8h2V6h-2z" clipRule="evenodd" />
                        </svg>
                        حذف
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2">
            <span className="text-xs text-slate-600">إجمالي الأصناف: {filledItems.length}</span>
            <span className="flex items-center gap-1 text-xs text-slate-600">
              إجمالي الكمية: {totalQuantity.toLocaleString("en-US")}
              <svg className="h-3.5 w-3.5 text-slate-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm.75-11.25a.75.75 0 00-1.5 0v4a.75.75 0 001.5 0v-4zm1 5.25a1 1 0 11-2 0 1 1 0 012 0z" clipRule="evenodd" />
              </svg>
            </span>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="success" disabled={saving} className="px-6">
          {saving ? "جارٍ الحفظ..." : mode === "create" ? "حفظ" : "حفظ التعديلات"}
        </Button>
        <span className="text-xs text-slate-500">Shift+Enter للحفظ السريع</span>
      </div>
    </form>
  );
}
