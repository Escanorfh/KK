"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { Card, CardBody, Alert } from "@/components/ui";
import { apiFetch, getErrorMessage } from "@/lib/api";

export default function DashboardPage() {
  const [stats, setStats] = useState<{ permits: number; projects: number; sectors: number; entities: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [permits, projects, sectors, entities] = await Promise.all([
          apiFetch<any>("/api/permits?limit=1"),
          apiFetch<any>("/api/reference-data/projects"),
          apiFetch<any>("/api/reference-data/sectors"),
          apiFetch<any>("/api/reference-data/requesting-entities"),
        ]);
        setStats({
          permits: permits.total ?? 0,
          projects: projects.data?.length ?? 0,
          sectors: sectors.data?.length ?? 0,
          entities: entities.data?.length ?? 0,
        });
      } catch (err) {
        setError(getErrorMessage(err));
      }
    })();
  }, []);

  return (
    <AppShell title="لوحة المتابعة">
      {error && <Alert type="error" message={error} />}
      {!stats && !error && <div className="text-slate-600">جارٍ تحميل المؤشرات...</div>}
      {stats && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { label: "إجمالي الأذونات", value: stats.permits },
            { label: "المشاريع النشطة", value: stats.projects },
            { label: "القطاعات النشطة", value: stats.sectors },
            { label: "جهات الطلب", value: stats.entities },
          ].map((s) => (
            <Card key={s.label}>
              <CardBody>
                <div className="text-sm text-slate-500">{s.label}</div>
                <div className="mt-2 text-3xl font-bold text-slate-900">{s.value}</div>
              </CardBody>
            </Card>
          ))}
        </div>
      )}
      <div className="mt-6">
        <Card>
          <CardBody>
            <h2 className="text-lg font-semibold mb-2">حالة المرحلة الحالية</h2>
            <p className="text-sm text-slate-700 leading-7">
              تم تنفيذ الوحدات الأساسية لإدارة أذونات الصرف والبيانات المرجعية وسجل التدقيق. المزامنة دون اتصال واستيراد/تصدير Excel سيتم تنفيذها في مراحل لاحقة.
            </p>
          </CardBody>
        </Card>
      </div>
    </AppShell>
  );
}