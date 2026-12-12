import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useState } from "react";
import toast from "react-hot-toast";
import {
  LayoutDashboard,
  CalendarDays,
  Table2,
  Wrench,
  ClipboardList,
  AlertTriangle,
  FileCog,
  Truck,
  PackagePlus,
  Droplets,
  Fuel,
  HardHat,
  FolderKanban,
  Users,
  Database,
  Code,
  SlidersHorizontal,
  PlusCircle,
  LogOut,
  List,
  X,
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
      { to: "/review", label: "مراجعة البيانات", icon: ClipboardList, roles: ["ROOT", "ADMIN"] },
      { to: "/users", label: "المستخدمين", icon: Users, roles: ["ROOT", "ADMIN"] },
      { to: "/data-management", label: "إدارة البيانات", icon: Database, roles: ["ROOT"] },
      { to: "/api-docs", label: "توصيف APIs", icon: Code, roles: ["ROOT"] },
      { to: "/inventory", label: "مخزون المشاريع", icon: PackagePlus, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
];

// @ts-ignore
function scopeLabel(user: { role: Role; projects?: { id: number; name: string }[] } | null) {
  if (!user) return "";
  if (user.role === "ROOT" || user.role === "ADMIN") return "كل المشاريع";
  const names = user.projects?.map((p) => p.name) ?? [];
  return names.length ? names.join("، ") : "بدون مشاريع";
}

export default function AppLayout() {
  const { user, logout, activeProjectName, availableProjects, switchProject } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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

  const filteredLinks = sections.flatMap((s) => s.links).filter((l) => !l.roles || (user && l.roles.includes(user.role)));

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar - Mobile & Desktop */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3">
          <button className="p-2 rounded-lg hover:bg-slate-100 text-slate-600" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
            {mobileMenuOpen ? <X size={20} /> : <List size={20} />}
          </button>
          <h1 className="text-lg font-extrabold text-primary-700">EFMS</h1>
        </div>
        {/* Drawer for all screens */}
        <div className={cn("fixed inset-0 z-50 bg-slate-900/50 transition-opacity", mobileMenuOpen ? "opacity-100" : "opacity-0 pointer-events-none")} onClick={() => setMobileMenuOpen(false)}>
          <div className="absolute right-0 top-0 bottom-0 w-80 bg-white p-4 overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4 border-b border-slate-100 pb-2">
              <div className="text-lg font-bold">القائمة الرئيسية</div>
              <button onClick={() => setMobileMenuOpen(false)}><X size={20} /></button>
            </div>
            <div className="space-y-1">
              {sections.map((section) => (
                <div key={section.title}>
                  <div className="px-2 mb-1.5 mt-2 text-[11px] font-semibold text-slate-400 uppercase">{section.title}</div>
                  <div className="space-y-0.5">
                    {section.links
                      .filter((l) => !l.roles || (user && l.roles.includes(user.role)))
                      .map(({ to, label, icon: Icon }) => (
                        <NavLink
                          key={to}
                          to={to}
                          onClick={() => setMobileMenuOpen(false)}
                          className="flex items-center gap-3 p-3 rounded-lg hover:bg-slate-50 transition-colors"
                        >
                          <Icon size={18} />
                          <span className="text-sm">{label}</span>
                        </NavLink>
                      ))}
                  </div>
                </div>
              ))}
            </div>
            <button onClick={handleLogout} className="mt-4 flex w-full items-center gap-3 p-3 rounded-xl bg-red-50 text-red-600 font-semibold border border-red-100">
              <LogOut size={18} />
              تسجيل الخروج
            </button>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <button
              onClick={() => setSwitcherOpen((o) => !o)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors"
              title="تغيير المشروع"
            >
              <FolderKanban size={14} className="text-primary-700" />
              <span className="truncate max-w-[220px] hidden md:block">المشروع الحالي: {activeProjectName ?? "—"}</span>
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
          <ConnectionStatus />
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-4 md:p-6 pb-20">
        <Outlet />
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 flex justify-around p-2 z-40">
        {filteredLinks.slice(0, 5).map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn("flex flex-col items-center gap-1 p-2 text-[10px] font-semibold", isActive ? "text-primary-700" : "text-slate-400")}
          >
            <Icon size={20} />
            <span className="truncate w-16 text-center">{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
