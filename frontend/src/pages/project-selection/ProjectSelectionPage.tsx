import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Loader2, FolderKanban } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { getApiError } from "@/lib/api";
import toast from "react-hot-toast";

/**
 * شاشة اختيار المشروع — Phase B.
 * تعرض المشاريع المتاحة للمستخدم (المصدر: backend عبر context) على هيئة Cards.
 */
export default function ProjectSelectionPage() {
  const { user, token, activeProjectId, availableProjects, isProjectOptionsLoading, selectProject, pendingParentId, chooseParent } = useAuth();
  const navigate = useNavigate();
  const [submittingId, setSubmittingId] = useState<number | null>(null);

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (activeProjectId) {
    return <Navigate to="/dashboard" replace />;
  }

  // مستخدم USER بمشروع واحد محدد: لا يظهر له خيار إطلاقًا — يُكمل تلقائيًا
  if (!isProjectOptionsLoading && user?.role === "USER" && availableProjects.length === 1) {
    void selectProject(availableProjects[0].id).catch(() => undefined);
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

  const children = pendingParentId
    ? availableProjects.filter((p) => p.parentProjectId === pendingParentId)
    : [];
  const parent = availableProjects.find((p) => p.id === pendingParentId);

  const loading = isProjectOptionsLoading;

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
          ) : availableProjects.length === 0 ? (
            <div className="py-16 text-center text-slate-500 text-sm font-semibold">لا توجد مشاريع متاحة لهذا المستخدم.</div>
          ) : (
            <>
              {!pendingParentId ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {availableProjects.filter((p) => p.parentProjectId == null).map((p) => (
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
              ) : null}

          {children.length > 0 && parent ? (
            <div className="mt-6 pt-6 border-t border-slate-200">
              <button
                onClick={() => chooseParent(null)}
                className="text-xs font-bold text-primary-700 hover:underline mb-3"
              >
                ← العودة لقائمة المشاريع الرئيسية
              </button>
              <h3 className="text-base font-bold text-slate-800 mb-1">
                مشاريع «{parent.name}» الداخلية
              </h3>
              <p className="text-xs text-slate-500 mb-4">اختر المشروع الداخلي للعمل عليه.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {children.map((p) => (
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
            </div>
          ) : null}
            </>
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
