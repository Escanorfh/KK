"use client";

import { AppShell } from "@/components/AppShell";
import { PermitForm } from "@/components/PermitForm";

export default function NewPermitPage() {
  return (
    <AppShell title="تسجيل إذن صرف جديد">
      <PermitForm mode="create" />
    </AppShell>
  );
}