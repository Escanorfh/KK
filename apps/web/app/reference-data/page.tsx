"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Button, Input, Alert } from "@/components/ui";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { ReferenceData } from "@/lib/types";

const TABS = [
  { key: "projects", label: "المشاريع" },
  { key: "sectors", label: "القطاعات" },
  { key: "requesting-entities", label: "جهات الطلب" },
  { key: "units", label: "الوحدات" },
] as const;

type TabKey = typeof TABS[number]["key"];

export default function ReferenceDataPage() {
  const [tab, setTab] = useState<TabKey>("projects");
  const [rows, setRows] = useState<ReferenceData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  async function load(currentTab: TabKey = tab) {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ data: ReferenceData[] }>(`/api/reference-data/${currentTab}?includeInactive=true`);
      setRows(res.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(tab); }, [tab]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/reference-data/${tab}`, { method: "POST", body: JSON.stringify({ name }) });
      setName("");
      await load();
    } catch (err) { setError(getErrorMessage(err)); }
    finally { setSaving(false); }
  }

  async function saveEdit(id: string) {
    setSaving(true); setError(null);
    try {
      await apiFetch(`/api/reference-data/${tab}/${id}`, { method: "PUT", body: JSON.stringify({ name: editingName }) });
      setEditingId(null);
      await load();
    } catch (err) { setError(getErrorMessage(err)); }
    finally { setSaving(false); }
  }

  async function toggleActive(row: ReferenceData) {
    setError(null);
    try {
      if (row.is_active) {
        await apiFetch(`/api/reference-data/${tab}/${row.id}`, { method: "DELETE" });
      } else {
        await apiFetch(`/api/reference-data/${tab}/${row.id}`, { method: "PUT", body: JSON.stringify({ isActive: true }) });
      }
      await load();
    } catch (err) { setError(getErrorMessage(err)); }
  }

  return (
    <AppShell title="إدارة البيانات المرجعية">
      <div className="flex flex-wrap gap-2 mb-4">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`px-4 py-2 rounded text-sm border ${tab === t.key ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-700 border-slate-300"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      <Card className="mb-4">
        <CardBody>
          <form onSubmit={create} className="flex gap-3 items-end flex-wrap">
            <div className="flex-1 min-w-[240px]">
              <Input label="اسم جديد" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <Button type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "إضافة"}</Button>
          </form>
        </CardBody>
      </Card>
      <Card>
        <CardBody>
          {loading ? <div className="text-slate-600">جارٍ التحميل...</div> : rows.length === 0 ? <div className="text-slate-600">لا توجد بيانات.</div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="text-right py-2 px-2">الاسم</th>
                    <th className="text-right py-2 px-2">الحالة</th>
                    <th className="text-right py-2 px-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b border-slate-100">
                      <td className="py-2 px-2">
                        {editingId === row.id ? (
                          <Input value={editingName} onChange={(e) => setEditingName(e.target.value)} />
                        ) : row.name}
                      </td>
                      <td className="py-2 px-2">{row.is_active ? "نشط" : "غير نشط"}</td>
                      <td className="py-2 px-2">
                        <div className="flex gap-2 flex-wrap">
                          {editingId === row.id ? (
                            <>
                              <Button variant="secondary" onClick={() => saveEdit(row.id)} disabled={saving}>حفظ</Button>
                              <Button variant="ghost" onClick={() => setEditingId(null)}>إلغاء</Button>
                            </>
                          ) : (
                            <>
                              <Button variant="secondary" onClick={() => { setEditingId(row.id); setEditingName(row.name); }}>تعديل</Button>
                              <Button variant="ghost" onClick={() => toggleActive(row)}>{row.is_active ? "تعطيل" : "تفعيل"}</Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>
    </AppShell>
  );
}