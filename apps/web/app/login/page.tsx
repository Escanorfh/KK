"use client";

import { FormEvent, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { getErrorMessage } from "@/lib/api";
import { Button, Input, Alert, Card, CardBody } from "@/components/ui";

export default function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(username, password);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
      <Card className="w-full max-w-md">
        <CardBody>
          <div className="mb-6 text-center">
            <h1 className="text-2xl font-bold text-slate-900">تسجيل الدخول</h1>
            <p className="mt-2 text-sm text-slate-600">نظام تسجيل ومتابعة أذونات الصرف وحركة البوابة</p>
          </div>
          <form onSubmit={onSubmit} className="space-y-4">
            {error && <Alert type="error" message={error} />}
            <Input label="اسم المستخدم" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
            <Input label="كلمة المرور" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            <Button type="submit" className="w-full" disabled={loading}>{loading ? "جارٍ الدخول..." : "دخول"}</Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}