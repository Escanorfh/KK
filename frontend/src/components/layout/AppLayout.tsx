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
  Download,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import ConnectionStatus from "@/components/ConnectionStatus";
import { runSync, getLastSyncAt, type SyncSummary } from "@/lib/offline/sync";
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
    title: "╪º┘ä┘à╪¬╪º╪¿╪╣╪⌐",
    links: [
      { to: "/dashboard", label: "┘ä┘ê╪¡╪⌐ ╪º┘ä┘à╪¬╪º╪¿╪╣╪⌐", icon: LayoutDashboard, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/day", label: "╪º┘ä╪│╪▒╪º┘â┘è ╪º┘ä┘è┘ê┘à┘è╪⌐ (DAY)", icon: CalendarDays, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/data-day", label: "╪╣╪▒╪╢ ╪º┘ä╪│╪¼┘ä╪º╪¬ (DATA DAY)", icon: Table2, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/work", label: "╪ú╪╣┘à╪º┘ä ╪º┘ä╪╡┘è╪º┘å╪⌐ (WORK)", icon: Wrench, roles: ["ROOT", "ADMIN", "MANAGER", "USER", "GPS"] },
      { to: "/data-work", label: "╪╣╪▒╪╢ ╪º┘ä╪╡┘è╪º┘å╪⌐ (DATA WORK)", icon: ClipboardList, roles: ["ROOT", "ADMIN", "MANAGER", "USER", "GPS"] },
    ],
  },
  {
    title: "╪º┘ä┘à╪▒╪º┘é╪¿╪⌐",
    links: [
      { to: "/faults", label: "╪¼╪»┘ê┘ä ╪º┘ä╪ú╪╣╪╖╪º┘ä", icon: AlertTriangle, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/repair-orders", label: "╪ú┘ê╪º┘à╪▒ ╪º┘ä╪Ñ╪╡┘ä╪º╪¡", icon: FileCog, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/transfers", label: "┘å┘é┘ä ╪º┘ä┘à╪╣╪»╪º╪¬", icon: Truck, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/need-requests", label: "╪╖┘ä╪¿╪º╪¬ ╪º┘ä╪º╪¡╪¬┘è╪º╪¼", icon: PackagePlus, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/oil-alerts", label: "╪¬┘å╪¿┘è┘ç╪º╪¬ ╪º┘ä╪▓┘è┘ê╪¬", icon: Droplets, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/oil-consumptions", label: "╪º╪│╪¬┘ç┘ä┘â╪º╪¬ ╪º┘ä╪▓┘è┘ê╪¬", icon: Fuel, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
  {
    title: "╪º┘ä╪¿┘è╪º┘å╪º╪¬ ╪º┘ä╪ú╪│╪º╪│┘è╪⌐",
    links: [
      { to: "/equipment", label: "╪│╪¼┘ä ╪º┘ä┘à╪╣╪»╪º╪¬", icon: HardHat, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
      { to: "/projects", label: "╪º┘ä┘à╪┤╪º╪▒┘è╪╣ ┘ê╪º┘ä┘é╪╖╪º╪╣╪º╪¬", icon: FolderKanban, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
  {
    title: "╪º┘ä╪Ñ╪»╪º╪▒╪⌐",
    links: [
      { to: "/equipment/new", label: "╪Ñ╪╢╪º┘ü╪⌐ ┘à╪╣╪»╪⌐ ╪¼╪»┘è╪»╪⌐", icon: PlusCircle, roles: ["ROOT"] },
      { to: "/tracking-modes", label: "╪ú┘ê╪╢╪º╪╣ ╪º┘ä╪¬╪¬╪¿╪╣ ┘ê╪º┘ä┘ü╪ª╪º╪¬", icon: SlidersHorizontal, roles: ["ROOT", "ADMIN"] },
      { to: "/review", label: "┘à╪▒╪º╪¼╪╣╪⌐ ╪º┘ä╪¿┘è╪º┘å╪º╪¬", icon: ClipboardList, roles: ["ROOT", "ADMIN"] },
      { to: "/users", label: "╪º┘ä┘à╪│╪¬╪«╪»┘à┘è┘å", icon: Users, roles: ["ROOT", "ADMIN"] },
      { to: "/data-management", label: "╪Ñ╪»╪º╪▒╪⌐ ╪º┘ä╪¿┘è╪º┘å╪º╪¬", icon: Database, roles: ["ROOT"] },
      { to: "/api-docs", label: "╪¬┘ê╪╡┘è┘ü APIs", icon: Code, roles: ["ROOT"] },
      { to: "/inventory", label: "┘à╪«╪▓┘ê┘å ╪º┘ä┘à╪┤╪º╪▒┘è╪╣", icon: PackagePlus, roles: ["ROOT", "ADMIN", "MANAGER", "USER"] },
    ],
  },
];

const ROLE_LABELS: Record<Role, string> = {
  ROOT: "╪¼╪░╪▒ ΓÇö ╪╡┘ä╪º╪¡┘è╪º╪¬ ┘â╪º┘à┘ä╪⌐",
  ADMIN: "┘à╪»┘è╪▒",
  MANAGER: "┘à╪»┘è╪▒ ┘à╪¬╪º╪¿╪╣╪⌐",
  USER: "┘à╪│╪¬╪«╪»┘à",
  GPS: "GPS",
};

function scopeLabel(user: { role: Role; projects?: { id: number; name: string }[] } | null) {
  if (!user) return "";
  if (user.role === "ROOT" || user.role === "ADMIN") return "┘â┘ä ╪º┘ä┘à╪┤╪º╪▒┘è╪╣";
  const names = user.projects?.map((p) => p.name) ?? [];
  return names.length ? names.join("╪î ") : "╪¿╪»┘ê┘å ┘à╪┤╪º╪▒┘è╪╣";
}

export default function AppLayout() {
  const { user, logout, activeProjectName, availableProjects, switchProject } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(() => getLastSyncAt());

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const s: SyncSummary = await runSync();
      setLastSync(s.lastSyncAt);
      if (s.rejected > 0 || s.conflicts > 0) {
        toast(
          `المزامنة: قُبل ${s.accepted}، مكرر ${s.duplicates}، مرفوض ${s.rejected}، تعارض ${s.conflicts} — راجع «حالة الاتصال» للتفاصيل`,
          { icon: "⚠️", duration: 6000 }
        );
      } else if (s.pulled > 0) {
        toast.success(`تمت المزامنة — جُلب ${s.pulled} سجلاً جديداً من الخادم`);
      } else if (s.accepted > 0 || s.duplicates > 0) {
        toast.success(`تمت المزامنة بنجاح (${s.accepted} عملية جديدة${s.duplicates ? `، ${s.duplicates} مكررة تم تجاهلها بأمان` : ""})`);
      } else {
        toast.success("لا توجد تغييرات جديدة");
      }
    } catch (err) {
      const code = (err as { code?: string }).code;
      const msg = err instanceof Error ? err.message : "فشلت المزامنة";
      if (code === "OFFLINE") toast.error(msg);
      else toast.error(`فشلت المزامنة: ${msg}`);
    } finally {
      setSyncing(false);
    }
  };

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
        "┘è┘ê╪¼╪» ╪╣┘à┘ä┘è╪º╪¬ ┘à╪¡┘ü┘ê╪╕╪⌐ ┘ä┘à ╪¬┘Å╪▒╪│┘ä ╪¿╪╣╪» ΓÇö ╪ú╪▒╪│┘ä┘ç╪º ╪ú┘ê ╪¬╪¼╪º┘ç┘ä┘ç╪º ┘à┘å ┬½╪¡╪º┘ä╪⌐ ╪º┘ä╪º╪¬╪╡╪º┘ä┬╗ ┘é╪¿┘ä ╪¬╪│╪¼┘è┘ä ╪º┘ä╪«╪▒┘ê╪¼",
        { duration: 5000 },
      );
      return;
    }
    navigate("/login", { replace: true });
  };

  const roleFilteredLinks = sections.flatMap((s) => s.links).filter((l) => !l.roles || (user && l.roles.includes(user.role)));

  const renderSidebarLinks = () => (
    <>
      {sections
        .map((section) => ({
          ...section,
          links: section.links.filter((l) => !l.roles || (user && l.roles.includes(user.role))),
        }))
        .filter((section) => section.links.length > 0)
        .map((section) => (
          <div key={section.title}>
            <div className="px-2 mb-1.5 text-[11px] font-semibold text-slate-500 uppercase">{section.title}</div>
            <div className="space-y-1">
              {section.links.map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  end
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors",
                      isActive ? "bg-primary-700 text-white font-semibold" : "text-slate-700 hover:bg-slate-100 hover:text-primary-700"
                    )}
                >
                  <Icon size={16} className="shrink-0" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </div>
          </div>
        ))}
    </>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar - Full width on all screens */}
      <header className="sticky top-0 z-40 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3">
          {/* Icon List Button - Opens sidebar drawer on mobile */}
          <button className="md:hidden p-2 rounded-lg hover:bg-slate-100 text-slate-600" onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
            {mobileMenuOpen ? <X size={20} /> : <List size={20} />}
          </button>
          <h1 className="text-lg font-extrabold text-primary-700">EFMS</h1>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <button
              onClick={() => setSwitcherOpen((o) => !o)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors"
              title="╪¬╪║┘è┘è╪▒ ╪º┘ä┘à╪┤╪▒┘ê╪╣"
            >
              <FolderKanban size={14} className="text-primary-700" />
              <span className="truncate max-w-[220px] hidden md:block">╪º┘ä┘à╪┤╪▒┘ê╪╣ ╪º┘ä╪¡╪º┘ä┘è: {activeProjectName ?? "ΓÇö"}</span>
            </button>
            {switcherOpen && (
              <div className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded-lg shadow-lg z-50 max-h-72 overflow-y-auto">
                <div className="px-3 py-2 text-[11px] font-semibold text-slate-500 border-b border-slate-100">╪º┘ä┘à╪┤╪º╪▒┘è╪╣ ╪º┘ä┘à╪¬╪º╪¡╪⌐</div>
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
                  ╪¬╪║┘è┘è╪▒ ╪º┘ä┘à╪┤╪▒┘ê╪╣ΓÇª
                </button>
              </div>
            )}
          </div>
          <button
            onClick={() => void handleSync()}
            disabled={syncing}
            title={lastSync ? `آخر مزامنة: ${new Date(lastSync).toLocaleString("ar-EG")}` : "مزامنة البيانات مع الخادم الآن"}
            className="flex items-center gap-1.5 rounded-full border border-primary-200 bg-primary-50 text-primary-700 px-3 py-1.5 text-[11px] font-bold hover:bg-primary-100 disabled:opacity-60 transition-colors"
          >
            <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />
            {syncing ? "جاري المزامنة…" : "مزامنة"}
          </button>
          <ConnectionStatus />
        </div>
      </header>

      {/* Body wrapper - Sidebar + Main side by side on desktop */}
      <div className="flex-1 flex flex-col md:flex-row">
        {/* Desktop Sidebar - Always visible on desktop, hidden on mobile */}
        <aside className="hidden md:block w-64 bg-white border-r border-slate-200 shadow-sm z-20">
          <div className="px-4 py-4 border-b border-slate-200">
            <h1 className="text-lg font-extrabold text-primary-700 tracking-wide">EFMS</h1>
            <p className="text-[11px] text-slate-400 mt-0.5">┘à╪¬╪º╪¿╪╣╪⌐ ╪º┘ä┘à╪╣╪»╪º╪¬ ┘ê╪º┘ä╪╡┘è╪º┘å╪⌐ ΓÇö ┘é╪º╪╡╪» ╪«┘è╪▒</p>
          </div>

          <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-4">
            {renderSidebarLinks()}
          </nav>

          <div className="px-3 pb-2">
            <a
              href="https://github.com/Escanorfh/KK/releases/latest/download/EFMS-Setup-x64.exe"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] text-slate-600 hover:bg-slate-100 hover:text-primary-700 transition-colors"
            >
              <Download size={16} className="shrink-0" />
              <span>╪¬┘å╪▓┘è┘ä ╪¬╪╖╪¿┘è┘é ╪º┘ä┘â┘à╪¿┘è┘ê╪¬╪▒</span>
            </a>
          </div>
          <div className="border-t border-slate-200 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800 truncate">{user?.name}</div>
                <div className="text-[11px] text-slate-400">{user ? ROLE_LABELS[user.role] : ""}</div>
                <div className="text-[10px] text-slate-500 truncate" title={scopeLabel(user)}>
                  {scopeLabel(user)}
                </div>
              </div>
              <button
                onClick={handleLogout}
                title="╪¬╪│╪¼┘è┘ä ╪º┘ä╪«╪▒┘ê╪¼"
                className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-red-600 transition-colors"
              >
                <LogOut size={16} />
              </button>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 p-4 md:p-6 pb-20">
          <Outlet />
        </main>
      </div>

      {/* Mobile Drawer Overlay - Shows only on mobile when menu is open */}
      {mobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)}>
          <aside className="absolute right-0 top-0 bottom-0 w-80 bg-white p-4 overflow-y-auto shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-4 border-b border-slate-100 pb-2">
              <div className="text-lg font-bold">╪º┘ä┘é╪º╪ª┘à╪⌐ ╪º┘ä╪▒╪ª┘è╪│┘è╪⌐</div>
              <button onClick={() => setMobileMenuOpen(false)}><X size={20} /></button>
            </div>
            <div className="space-y-1">
              {sections
                .map((section) => ({
                  ...section,
                  links: section.links.filter((l) => !l.roles || (user && l.roles.includes(user.role))),
                }))
                .filter((section) => section.links.length > 0)
                .map((section) => (
                  <div key={section.title}>
                    <div className="px-2 mb-1.5 mt-2 text-[11px] font-semibold text-slate-400 uppercase">{section.title}</div>
                    <div className="space-y-0.5">
                      {section.links.map(({ to, label, icon: Icon }) => (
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
              ╪¬╪│╪¼┘è┘ä ╪º┘ä╪«╪▒┘ê╪¼
            </button>
          </aside>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 flex justify-around p-2 z-40">
        {roleFilteredLinks.slice(0, 5).map(({ to, label, icon: Icon }) => (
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
