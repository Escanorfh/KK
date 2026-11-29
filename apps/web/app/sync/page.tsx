"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Card, Badge } from "@/components/ui";
import { getErrorMessage, isDesktop } from "@/lib/api";

type SyncStatus = {
  running: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastRunAt: string | null;
  pendingCount: number;
  conflictCount: number;
  failedCount: number;
  syncedCount: number;
  online?: boolean;
};

function fmtDate(v?: string | null) {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString("ar-EG");
}

function statusLabel(status: string) {
  const map: Record<string, string> = {
    pending: "بانتظار المزامنة",
    processing: "قيد المزامنة",
    synced: "تمت المزامنة",
    conflict: "تعارض",
    failed: "فشل",
  };
  return map[status] ?? status;
}

function statusTone(status: string): "neutral" | "warn" | "ok" | "danger" {
  if (status === "synced") return "ok";
  if (status === "conflict" || status === "failed") return "danger";
  if (status === "pending" || status === "processing") return "warn";
  return "neutral";
}

export default function SyncCenterPage() {
  const [desktop, setDesktop] = useState(false);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [outbox, setOutbox] = useState<any[]>([]);
  const [conflicts, setConflicts] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedConflict, setSelectedConflict] = useState<any | null>(null);

  const load = useCallback(async () => {
    if (!isDesktop()) { setDesktop(false); return; }
    setDesktop(true);
    try {
      const d = window.desktop;
      const [s, o, c] = await Promise.all([d.sync.status(), d.outbox.list(100), d.conflicts.list()]);
      setStatus(s);
      setOutbox(o?.data ?? []);
      setConflicts(c?.data ?? []);
      setError(null);
    } catch (e) {
      setError(getErrorMessage(e));
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!desktop) return;
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [desktop, load]);

  async function syncNow() {
    if (!isDesktop()) return;
    setBusy(true);
    try {
      await window.desktop.sync.now();
      await load();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function keepServer(conflictId: string) {
    setBusy(true);
    try {
      await window.desktop.conflicts.resolveKeepServer(conflictId);
      setSelectedConflict(null);
      await load();
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  }

  async function applyLocal(conflictId: string) {
    setBusy(true);
    try {
      await window.desktop.conflicts.resolveApplyLocal(conflictId);
      setSelectedConflict(null);
      await load();
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  }

  return (
    <AppShell title="مركز المزامنة" actions={
      desktop ? <button onClick={syncNow} disabled={busy} className="rounded bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-800 disabled:opacity-50">{busy ? "جارٍ المزامنة..." : "مزامنة الآن"}</button> : undefined
    }>
      {!desktop && (
        <Card><div className="text-slate-700">مركز المزامنة متاح في تطبيق سطح المكتب. نسخة الويب تعمل مباشرة مع الخادم المركزي.</div></Card>
      )}

      {desktop && (
        <div className="space-y-6">
          {error && <div className="rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card><div className="text-sm text-slate-500">حالة الاتصال</div><div className="mt-2"><Badge tone={status?.online ? "ok" : "warn"}>{status?.online ? "متصل" : "غير متصل"}</Badge></div></Card>
            <Card><div className="text-sm text-slate-500">آخر مزامنة ناجحة</div><div className="mt-2 font-medium">{fmtDate(status?.lastSuccessAt)}</div></Card>
            <Card><div className="text-sm text-slate-500">آخر تشغيل</div><div className="mt-2 font-medium">{fmtDate(status?.lastRunAt)}</div></Card>
            <Card><div className="text-sm text-slate-500">حالة المحرك</div><div className="mt-2"><Badge tone={status?.running ? "warn" : "neutral"}>{status?.running ? "قيد التشغيل" : "جاهز"}</Badge></div></Card>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
            <Card><div className="text-sm text-slate-500">بانتظار المزامنة</div><div className="mt-2 text-2xl font-bold">{status?.pendingCount ?? 0}</div></Card>
            <Card><div className="text-sm text-slate-500">قيد المعالجة</div><div className="mt-2 text-2xl font-bold">{status?.running ? "نشط" : "0"}</div></Card>
            <Card><div className="text-sm text-slate-500">تمت مزامنتها</div><div className="mt-2 text-2xl font-bold">{status?.syncedCount ?? 0}</div></Card>
            <Card><div className="text-sm text-slate-500">تعارضات</div><div className="mt-2 text-2xl font-bold text-red-700">{status?.conflictCount ?? 0}</div></Card>
            <Card><div className="text-sm text-slate-500">فشل دائم</div><div className="mt-2 text-2xl font-bold text-red-700">{status?.failedCount ?? 0}</div></Card>
          </div>

          {status?.lastError ? <Card><div className="text-sm font-medium text-red-700">آخر خطأ مزامنة</div><div className="mt-2 text-sm text-red-600">{status.lastError}</div></Card> : null}

          <Card>
            <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">التعارضات المفتوحة</h2><Badge tone={conflicts.length ? "danger" : "ok"}>{conflicts.length}</Badge></div>
            {conflicts.length === 0 ? <div className="text-sm text-slate-500">لا توجد تعارضات مفتوحة.</div> : (
              <div className="space-y-3">
                {conflicts.map((c) => (
                  <div key={c.id} className="rounded border border-slate-200 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">إذن رقم: {c.permit_number ?? c.entity_id}</div>
                        <div className="text-sm text-slate-600">{c.reason}</div>
                        <div className="text-xs text-slate-500">وقت الرصد: {fmtDate(c.created_at)}</div>
                      </div>
                      <div className="flex gap-2">
                        <button onClick={() => setSelectedConflict(c)} className="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">مراجعة</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {selectedConflict && (
            <Card>
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold">مراجعة التعارض</h2>
                <button onClick={() => setSelectedConflict(null)} className="text-sm text-slate-600 hover:text-slate-900">إغلاق</button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded border border-slate-200 p-3">
                  <div className="mb-2 font-medium">النسخة المحلية</div>
                  <pre className="whitespace-pre-wrap text-xs text-slate-700" dir="ltr">{JSON.stringify(JSON.parse(selectedConflict.local_payload_json || "null"), null, 2)}</pre>
                </div>
                <div className="rounded border border-slate-200 p-3">
                  <div className="mb-2 font-medium">نسخة الخادم</div>
                  <pre className="whitespace-pre-wrap text-xs text-slate-700" dir="ltr">{JSON.stringify(JSON.parse(selectedConflict.server_payload_json || "null"), null, 2)}</pre>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button disabled={busy} onClick={() => keepServer(selectedConflict.id)} className="rounded bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-800 disabled:opacity-50">اعتماد نسخة الخادم</button>
                <button disabled={busy} onClick={() => applyLocal(selectedConflict.id)} className="rounded border border-amber-500 px-4 py-2 text-sm text-amber-800 hover:bg-amber-50 disabled:opacity-50">إعادة تطبيق التغييرات المحلية كتحديث جديد</button>
              </div>
              <div className="mt-2 text-xs text-slate-500">إعادة تطبيق التغييرات المحلية تنشئ عملية تحديث جديدة مبنية على أحدث إصدار خادم بعد المراجعة.</div>
            </Card>
          )}

          <Card>
            <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">سجل العمليات المحلية</h2><Badge tone="neutral">{outbox.length}</Badge></div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead><tr className="border-b border-slate-200 text-right text-slate-600">
                  <th className="px-2 py-2">الكيان</th><th className="px-2 py-2">العملية</th><th className="px-2 py-2">الحالة</th><th className="px-2 py-2">المحاولات</th><th className="px-2 py-2">آخر خطأ</th><th className="px-2 py-2">الوقت</th>
                </tr></thead>
                <tbody>
                  {outbox.map((op) => (
                    <tr key={op.id} className="border-b border-slate-100 align-top">
                      <td className="px-2 py-2" dir="ltr">{op.entity_type}:{String(op.entity_id).slice(0, 8)}</td>
                      <td className="px-2 py-2">{op.operation_type}</td>
                      <td className="px-2 py-2"><Badge tone={statusTone(op.status)}>{statusLabel(op.status)}</Badge></td>
                      <td className="px-2 py-2">{op.retry_count}</td>
                      <td className="px-2 py-2 text-red-600">{op.last_error ?? "—"}</td>
                      <td className="px-2 py-2">{fmtDate(op.created_at)}</td>
                    </tr>
                  ))}
                  {outbox.length === 0 && <tr><td colSpan={6} className="px-2 py-4 text-center text-slate-500">لا توجد عمليات مسجلة.</td></tr>}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </AppShell>
  );
}