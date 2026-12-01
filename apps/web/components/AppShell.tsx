"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { ReactNode, useEffect } from "react";
import { isDesktop } from "@/lib/api";

const nav = [
  { href: "/dashboard", label: "لوحة المتابعة" },
  { href: "/permits/new", label: "إذن صرف جديد" },
  { href: "/permits", label: "عرض البيانات" },
  { href: "/reference-data", label: "البيانات المرجعية" },
  { href: "/import", label: "مركز Excel" },
  { href: "/reports", label: "التقارير" },
  { href: "/sync", label: "مركز المزامنة" },
  { href: "/audit", label: "سجل التدقيق" },
];

export function AppShell({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    if (!isDesktop()) return;
    const onOnline = () => { void window.desktop?.sync?.now?.(); };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-600">جارٍ التحميل...</div>;
  }
  if (!user) return null;

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-slate-900 text-white shadow">
        <div className="mx-auto max-w-7xl px-4 py-3 flex items-center justify-between gap-4">
          <div>
            <div className="text-lg font-bold">نظام أذونات الصرف وحركة البوابة</div>
            <div className="text-xs text-slate-300">بيئة تشغيل مؤسسية</div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-slate-200">{user.display_name}</span>
            <button onClick={logout} className="rounded bg-slate-700 px-3 py-1.5 hover:bg-slate-600">تسجيل الخروج</button>
          </div>
        </div>
        <nav className="bg-slate-800 border-t border-slate-700">
          <div className="mx-auto max-w-7xl px-4 flex flex-wrap gap-1">
            {nav.map((item) => {
              const active = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
              return (
                <Link key={item.href} href={item.href}
                  className={`px-3 py-2 text-sm border-b-2 ${active ? "border-amber-400 text-white" : "border-transparent text-slate-300 hover:text-white"}`}>
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-5 flex items-center justify-between gap-4 flex-wrap">
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          {actions}
        </div>
        {children}
      </main>
    </div>
  );
}