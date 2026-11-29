"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Button, Input, Select, Alert } from "@/components/ui";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { AuditLog } from "@/lib/types";

export default function AuditPage() {
  const [rows, setRows] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [entityType, setEntityType] = useState("");
  const [action, setAction] = useState("");

  async function load() {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (entityType) params.set("entityType", entityType);
      if (action) params.set("action", action);
      const res = await apiFetch<{ data: AuditLog[]; total: number }>(`/api/audit-logs?${params.toString()}`);
      setRows(res.data);
      setTotal(res.total);
    } catch (err) { setError(getErrorMessage(err)); }
    finally { setLoading(false); }
  }

  useEffect(() => { load(); }, []); // eslint-disable-line

  return (
    <AppShell title="سجل التدقيق">
      {error && <div className="mb-4"><Alert type="error" message={error} /></div>}
      <Card className="mb-4">
        <CardBody>
          <div className="grid gap-3 md:grid-cols-4 items-end">
            <Select label="نوع الكيان" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
              <option value="">الكل</option>
              <option value="disbursement_permit">أذونات الصرف</option>
              <option value="projects">المشاريع</option>
              <option value="sectors">القطاعات</option>
              <option value="requesting_entities">جهات الطلب</option>
              <option value="units">الوحدات</option>
            </Select>
            <Input label="الإجراء" value={action} onChange={(e) => setAction(e.target.value)} placeholder="مثال: permit.updated" />
            <div className="md:col-span-2 flex gap-2">
              <Button onClick={() => void load()}>بحث</Button>
              <Button variant="secondary" onClick={() => { setEntityType(""); setAction(""); setTimeout(() => void load(), 0); }}>مسح</Button>
            </div>
          </div>
        </CardBody>
      </Card>
      <Card>
        <CardBody>
          <div className="mb-3 text-sm text-slate-600">الإجمالي: {total}</div>
          {loading ? <div className="text-slate-600">جارٍ التحميل...</div> : rows.length === 0 ? <div className="text-slate-600">لا توجد سجلات.</div> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[900px]">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="text-right py-2 px-2">الوقت</th>
                    <th className="text-right py-2 px-2">المستخدم</th>
                    <th className="text-right py-2 px-2">الإجراء</th>
                    <th className="text-right py-2 px-2">الكيان</th>
                    <th className="text-right py-2 px-2">المعرّف</th>
                    <th className="text-right py-2 px-2">التفاصيل</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-b border-slate-100 align-top">
                      <td className="py-2 px-2" dir="ltr">{new Date(r.created_at).toLocaleString("ar-EG")}</td>
                      <td className="py-2 px-2">{r.user_display_name ?? r.user_id ?? "—"}</td>
                      <td className="py-2 px-2"><code className="text-xs bg-slate-100 px-1 py-0.5 rounded">{r.action}</code></td>
                      <td className="py-2 px-2">{r.entity_type}</td>
                      <td className="py-2 px-2" dir="ltr"><span className="text-xs">{r.entity_id ?? "—"}</span></td>
                      <td className="py-2 px-2">
                        <details>
                          <summary className="cursor-pointer text-slate-700">عرض</summary>
                          <pre className="mt-2 text-xs bg-slate-50 p-2 rounded overflow-auto max-w-[420px] whitespace-pre-wrap" dir="ltr">{JSON.stringify(r.metadata, null, 2)}</pre>
                        </details>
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