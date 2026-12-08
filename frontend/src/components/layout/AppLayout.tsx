import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useState } from "react";
import toast from "react-hot-toast";
import {
  LayoutDashboard,
  CalendarDays,
  Table2,
  Wrench,
  ClipboardList,
  ClipboardCheck,
  AlertTriangle,
  Droplets,
  Fuel,
  FileCog,
  Truck,
  PackagePlus,
  Package,
  HardHat,
  FolderKanban,
  Users,
  Database,
  Code,
  SlidersHorizontal,
  PlusCircle,
  LogOut,
  Download,
} from "lucide-react";
import { cn } from "@/lib/utils";
import ConnectionStatus from "@/components/ConnectionStatus";
import { useAuth } from "@/context/AuthContext";
import type { Role } from "@/types";

interface NavLink {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles?: Role[];
}

const sections: { title: string; links: NavLink[] }[] = [
  {
    title: "المتابعة",
    links: [
      { to: "/dashboard", label: "لوحة المتابعة", icon: LayoutDashboard, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/day", label: "السراكي اليومية (DAY)", icon: CalendarDays, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/data-day", label: "عرض السجلات (DATA DAY)", icon: Table2, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/work", label: "أعمال الصيانة (WORK)", icon: Wrench, roles: ["ROOT", "ADMIN", "MANAGER", "USER", "GPS"] },
      { to: "/data-work", label: "عرض الصيانة (DATA WORK)", icon: ClipboardList, roles: ["ROOT", "ADMIN", "MANAGER", "USER", "GPS"] },
    ],
  },
  {
    title: "المراقبة",
    links: [
      { to: "/faults", label: "جدول الأعطال", icon: AlertTriangle, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/repair-orders", label: "أوامر الإصلاح", icon: FileCog, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/transfers", label: "نقل المعدات", icon: Truck, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/need-requests", label: "طلبات الاحتياج", icon: PackagePlus, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/oil-alerts", label: "تنبيهات الزيوت", icon: Droplets, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/oil-consumptions", label: "استهلكات الزيوت", icon: Fuel, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
  {
    title: "البيانات الأساسية",
    links: [
      { to: "/equipment", label: "سجل المعدات", icon: HardHat, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/projects", label: "المشاريع والقطاعات", icon: FolderKanban, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
  {
    title: "الإدارة",
    links: [
      { to: "/equipment/new", label: "إضافة معدة جديدة", icon: PlusCircle, roles: ["ROOT"] },
      { to: "/tracking-modes", label: "أوضاع التتبع والفئات", icon: SlidersHorizontal, roles: ["ROOT", "ADMIN"] },
      { to: "/review", label: "مراجعة البيانات", icon: ClipboardCheck, roles: ["ROOT", "ADMIN"] },
      { to: "/users", label: "المستخدمين", icon: Users, roles: ["ROOT", "ADMIN"] },
      { to: "/data-management", label: "إدارة البيانات", icon: Database, roles: ["ROOT"] },
      { to: "/api-docs", label: "توصيف APIs", icon: Code, roles: ["ROOT"] },
      { to: "/inventory", label: "مخزون المشاريع", icon: Package, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
];

const ROLE_LABELS: Record<Role, string> = {
  ROOT: "جذر — صلاحيات كاملة",
  ADMIN: "مدير",
  MANAGER: "مدير متابعة",
  USER: "مستخدم",
  GPS: "GPS",
};

function scopeLabel(user: { role: Role; projects?: { id: number; name: string }[] } | null) {
  if (!user) return "";
  if (user.role === "ROOT" || user.role === "ADMIN") return "كل المشاريع";
  const names = user.projects?.map((p) => p.name) ?? [];
  return names.length ? names.join("، ") : "بدون مشاريع";
}

export default function AppLayout() {
  const { user, logout, activeProjectName, availableProjects, switchProject } = useAuth();
  const navigate = useNavigate();
  const [switcherOpen, setSwitcherOpen] = useState(false);

  const handleSwitch = async (pid: number) => {
    setSwitcherOpen(false);
    try {
      await switchProject(pid);
    } catch {
      return;
    }
    navigate("/dashboard");
  };

  const handleLogout = async () => {
    const success = await logout();
    if (!success) {
      toast.error(
        "يوجد عمليات محفوظة لم تُرسل بعد — أرسلها أو تجاهلها من «حالة الاتصال» قبل تسجيل الخروج",
        { duration: 5000 },
      );
      return;
    }
    navigate("/login", { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-slate-100">
      <aside className="w-64 bg-slate-900 text-slate-200 flex flex-col fixed inset-y-0 right-0 print:hidden">
        <div className="px-5 py-4 border-b border-slate-800">
          <h1 className="text-lg font-extrabold text-white tracking-wide">EFMS</h1>
          <p className="text-[11px] text-slate-400 mt-0.5">متابعة المعدات والصيانة — قاصد خير</p>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-4">
          {sections
            .map((section) => ({
              ...section,
              links: section.links.filter(
                (l) => !l.roles || (user && l.roles.includes(user.role))
              ),
            }))
            .filter((section) => section.links.length > 0)
            .map((section) => (
              <div key={section.title}>
                <div className="px-2 mb-1.5 text-[11px] font-semibold text-slate-500 uppercase">
                  {section.title}
                </div>
                <div className="space-y-1">
                  {section.links.map(({ to, label, icon: Icon }) => (
                    <NavLink
                      key={to}
                      to={to}
                      end
                      className={({ isActive }) =>
                        cn(
                          "flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors",
                          isActive
                            ? "bg-primary-700 text-white font-semibold"
                            : "text-slate-300 hover:bg-slate-800 hover:text-white"
                        )
                      }
                    >
                      <Icon size={16} className="shrink-0" />
                      <span>{label}</span>
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
        </nav>

        <div className="px-3 pb-2">
          <a
            href="https://github.com/Escanorfh/KK/releases/latest/download/EFMS-Setup-x64.exe"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <Download size={16} className="shrink-0" />
            <span>تنزيل تطبيق الكمبيوتر</span>
          </a>
        </div>
        <div className="border-t border-slate-800 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{user?.name}</div>
              <div className="text-[11px] text-slate-400">
                {user ? ROLE_LABELS[user.role] : ""}
              </div>
              <div className="text-[10px] text-slate-500 truncate" title={scopeLabel(user)}>
                {scopeLabel(user)}
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="تسجيل الخروج"
              className="p-2 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex-1 mr-64 flex flex-col min-h-screen print:mr-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between gap-3 sticky top-0 z-40 print:hidden">
          <div className="text-sm font-semibold text-slate-700">نظام متابعة المعدات والصيانة</div>
          <div className="flex items-center gap-3">
            <div className="relative">
              <button
                onClick={() => setSwitcherOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors"
                title="تغيير المشروع"
              >
                <FolderKanban size={14} className="text-primary-700" />
                <span className="truncate max-w-[220px]">المشروع الحالي: {activeProjectName ?? "—"}</span>
              </button>
              {switcherOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded-lg shadow-lg z-50 max-h-72 overflow-y-auto">
                  <div className="px-3 py-2 text-[11px] font-semibold text-slate-500 border-b border-slate-100">المشاريع المتاحة</div>
                  {availableProjects.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => void handleSwitch(p.id)}
                      className="w-full text-start px-3 py-2 text-[13px] text-slate-700 hover:bg-slate-50 border-b border-slate-100 last:border-0"
                    >
                      {p.name}
                      {p.code ? <span className="text-slate-400 font-mono text-[11px]"> ({p.code})</span> : null}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setSwitcherOpen(false);
                      navigate("/select");
                    }}
                    className="w-full text-start px-3 py-2 text-[13px] font-semibold text-primary-700 hover:bg-primary-50"
                  >
                    تغيير المشروع…
                  </button>
                </div>
              )}
            </div>
            <a
              href="https://github.com/Escanorfh/KK/releases/latest/download/EFMS-Setup-x64.exe"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-xs font-semibold px-3 py-1.5 transition-colors"
              title="تنزيل تطبيق الكمبيوتر"
            >
              <Download size={14} />
              تنزيل تطبيق الكمبيوتر
            </a>
            <div className="text-xs text-slate-500">
              {new Date().toLocaleDateString("ar-EG", {
                weekday: "long",
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </div>
            <ConnectionStatus />
          </div>
        </header>
        <main className="flex-1 p-6 print:p-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
