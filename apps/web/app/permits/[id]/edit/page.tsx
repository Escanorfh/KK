"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { PermitForm } from "@/components/PermitForm";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { Permit } from "@/lib/types";
import { Alert } from "@/components/ui";

export default function EditPermitPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [permit, setPermit] = useState<Permit | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch<{ data: Permit }>(`/api/permits/${params.id}`);
        setPermit(res.data);
      } catch (err) { setError(getErrorMessage(err)); }
    })();
  }, [params.id]);

  return (
    <AppShell title="تعديل إذن صرف">
      {error && <Alert type="error" message={error} />}
      {!permit && !error && <div className="text-slate-600">جارٍ تحميل الإذن...</div>}
      {permit && <PermitForm mode="edit" initialPermit={permit} onSaved={() => router.push("/permits")} />}
    </AppShell>
  );
}