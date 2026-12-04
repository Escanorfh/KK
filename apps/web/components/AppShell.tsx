"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "./AuthProvider";
import { ReactNode, useEffect } from "react";
import { isDesktop } from "@/lib/api";

const nav = [
  { href: "/permits/new", label: "إذن صرف جديد" },
  { href: "/permits", label: "عرض البيانات" },
  { href: "/import", label: "مركز Excel" },
];

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "؟";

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
    return <div className="flex min-h-screen items-center justify-center text-slate-600">جارٍ التحميل...</div>;
  }
  if (!user) return null;

  const isActive = (href: string) =>
    href === "/permits"
      ? pathname === "/permits" || (pathname.startsWith("/permits/") && !pathname.startsWith("/permits/new"))
      : pathname === href || pathname.startsWith(href + "/");

  return (
    <div className="min-h-screen bg-[#f4f7fa] text-slate-900">
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-slate-700 bg-slate-800 text-white md:flex">
          <div className="border-b border-slate-700 px-4 py-4">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-emerald-600 text-sm font-bold">SARF</span>
              <div className="min-w-0">
                <div className="text-sm font-bold">نظام أذونات الصرف</div>
                <div className="text-[11px] leading-tight text-slate-400">إدارة ومراقبة أذونات الصرف</div>
              </div>
            </div>
          </div>

          <nav className="flex-1 space-y-1 overflow-y-auto px-2 py-3">
            {nav.map((item) => (
              <Link key={item.href} href={item.href}
                className={`flex items-center gap-2 rounded px-3 py-2 text-sm ${isActive(item.href) ? "bg-slate-700 font-medium text-white" : "text-slate-200 hover:bg-slate-700 hover:text-white"}`}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="border-t border-slate-700 p-3">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-700 text-xs font-bold">{initials(user.display_name)}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{user.display_name}</div>
                <div className="text-[11px] text-slate-400">مستخدم النظام</div>
              </div>
              <button onClick={logout} className="rounded bg-slate-700 px-2 py-1 text-xs text-slate-200 hover:bg-slate-600">خروج</button>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="border-b border-slate-200 bg-white">
            <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
              <div className="flex min-w-0 items-center gap-2 text-sm text-slate-600">
                <span className="hidden sm:inline">الرئيسية</span>
                <span className="hidden text-slate-300 sm:inline">/</span>
                <span className="truncate font-medium text-slate-900">{title}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="hidden text-sm text-slate-500 lg:inline">آخر مزامنة: منذ دقيقة</span>
                <span className="h-2 w-2 rounded-full bg-emerald-500" aria-label="متصل" />
                <div className="flex items-center gap-2 md:hidden">
                  <span className="text-sm text-slate-700">{user.display_name}</span>
                  <button onClick={logout} className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50">خروج</button>
                </div>
              </div>
            </div>
            <nav className="flex flex-wrap gap-1 border-t border-slate-200 px-4 py-2 md:hidden">
              {nav.map((item) => (
                <Link key={item.href} href={item.href}
                  className={`rounded px-3 py-1.5 text-sm ${isActive(item.href) ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                  {item.label}
                </Link>
              ))}
            </nav>
          </header>

          <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
              <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
              {actions}
            </div>
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}