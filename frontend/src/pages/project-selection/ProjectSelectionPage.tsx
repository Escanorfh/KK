import { useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Loader2, FolderKanban, RefreshCw, WifiOff, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { getApiError } from "@/lib/api";
import toast from "react-hot-toast";

/**
 * شاشة اختيار المشروع — Phase B.
 * تعرض المشاريع المتاحة للمستخدم (المصدر: backend عبر context) على هيئة Cards.
 */
export default function ProjectSelectionPage() {
  const {
    token,
    activeProjectId,
    availableProjects,
    projectsLoading,
    projectsError,
    projectsSource,
    refreshProjects,
    selectProject,
    availableSectors,
    activeSectorId,
    selectSector,
  } = useAuth();
  const navigate = useNavigate();
  const [submittingId, setSubmittingId] = useState<number | null>(null);

  // عند فتح الصفحة: إعادة جلب من الخادم مرة واحدة (يعالج ربط المشروع بعد أول login)
  useEffect(() => {
    void refreshProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (activeProjectId) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleSelect = async (projectId: number) => {
    setSubmittingId(projectId);
    try {
      await selectProject(projectId);
      navigate("/dashboard");
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setSubmittingId(null);
    }
  };

  const loading = projectsLoading;

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary-700 text-white text-2xl font-extrabold mb-3">
            EF
          </div>
          <h1 className="text-2xl font-extrabold text-slate-800">EFMS</h1>
          <p className="text-slate-500 text-sm mt-1">نظام متابعة المعدات والصيانة</p>
        </div>

        <div className="bg-white rounded-2xl shadow-xl p-6">
          <h2 className="text-lg font-bold text-slate-800 mb-1">اختر المشروع</h2>
          <p className="text-xs text-slate-500 mb-5">المشروع النشط سيُحدَّد بعد اختيارك، وستعمل جميع واجهات النظام ضمن هذا المشروع.</p>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-slate-500 text-sm font-semibold">
              <Loader2 size={18} className="animate-spin" />
              جارٍ تحميل المشاريع…
            </div>
          ) : projectsError ? (
            <div className="py-10 text-center">
              <p className="text-red-600 text-sm font-semibold mb-1">تعذّر تحميل المشاريع</p>
              <p className="text-slate-500 text-xs mb-5">{projectsError}</p>
              <button
                onClick={() => void refreshProjects()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary-700 text-white text-sm font-bold hover:bg-primary-800 transition-colors"
              >
                <RefreshCw size={15} />
                إعادة المحاولة
              </button>
            </div>
          ) : availableProjects.length === 0 && availableSectors.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-slate-700 text-sm font-semibold mb-1">لا توجد مشاريع مربوطة بحسابك.</p>
              <p className="text-slate-500 text-xs mb-5">تواصل مع الإدارة لربط مشروع بحسابك.</p>
              <button
                onClick={() => void refreshProjects()}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-sm font-bold hover:bg-slate-50 transition-colors"
              >
                <RefreshCw size={15} />
                إعادة المحاولة
              </button>
            </div>
          ) : (
            <>
              {projectsSource === "cache" && (
                <div className="mb-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800">
                  <WifiOff size={15} className="shrink-0" />
                  <span>أنت تعمل بدون اتصال، قد تكون القائمة غير محدّثة.</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {availableProjects.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => void handleSelect(p.id)}
                    disabled={submittingId != null}
                    className="text-start rounded-xl border border-slate-200 bg-white px-5 py-4 transition-all hover:border-primary-500 hover:shadow-lg disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-primary-50 text-primary-700 flex items-center justify-center">
                        <FolderKanban size={20} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-800 truncate">{p.name}</div>
                        {p.code ? <div className="text-[11px] font-semibold text-slate-500 font-mono">{p.code}</div> : null}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}

          {availableSectors.length > 0 && (
            <div className="mt-6 pt-6 border-t border-slate-200">
              <h3 className="text-base font-bold text-slate-800 mb-1">اختر القطاع</h3>
              <p className="text-xs text-slate-500 mb-4">
                صلاحية القطاع مستقلة عن المشاريع — تظهر لك مواقعه في كل المشاريع المرتبطة به، دون معدات المشاريع الأخرى.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {availableSectors.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => {
                      selectSector(s.id);
                      navigate("/dashboard");
                    }}
                    className={cn(
                      "text-start rounded-xl border px-5 py-4 transition-all hover:shadow-lg",
                      activeSectorId === s.id
                        ? "border-emerald-500 bg-emerald-50"
                        : "border-slate-200 bg-white hover:border-emerald-500"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                        <MapPin size={20} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-800 truncate">{s.name}</div>
                        <div className="text-[11px] font-semibold text-emerald-700">قطاع</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-8 pt-6 border-t border-slate-100">
            <button
              onClick={() => navigate("/dashboard")}
              disabled={submittingId != null}
              className="w-full py-3.5 px-6 rounded-xl border-2 border-slate-300 bg-white text-slate-700 font-bold text-lg transition-all hover:border-primary-600 hover:bg-primary-50 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <FolderKanban size={18} className="text-slate-400" />
              تخطي اختيار المشروع والمتابعة للوحة التحكم
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
