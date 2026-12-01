"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { getErrorMessage } from "@/lib/api";
import { Button, Input, Alert, Card, CardBody } from "@/components/ui";

export default function ChangePasswordPage() {
  const { user, changePassword, logout } = useAuth();
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("تأكيد كلمة المرور غير مطابق");
      return;
    }
    setLoading(true);
    try {
      await changePassword(currentPassword, newPassword);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4" dir="rtl">
      <Card className="w-full max-w-md">
        <CardBody>
          <div className="mb-6 text-center">
            <h1 className="text-2xl font-bold text-slate-900">تغيير كلمة المرور</h1>
            <p className="mt-2 text-sm text-slate-600">
              {user?.password_change_required
                ? "يجب اختيار كلمة مرور جديدة قبل متابعة العمل."
                : "يمكنك تحديث كلمة المرور الخاصة بحسابك من هنا."}
            </p>
          </div>
          <form onSubmit={onSubmit} className="space-y-4">
            {error && <Alert type="error" message={error} />}
            <Input
              label="كلمة المرور الحالية"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
            <Input
              label="كلمة المرور الجديدة"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
            />
            <Input
              label="تأكيد كلمة المرور الجديدة"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
            />
            <p className="text-xs text-slate-500">٨ أحرف على الأقل، وتحتوي على حرف ورقم.</p>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "جارٍ الحفظ..." : "حفظ كلمة المرور"}
            </Button>
            <Button type="button" variant="secondary" className="w-full" onClick={async () => {
              await logout();
              router.push("/login");
            }}>
              تسجيل الخروج
            </Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
