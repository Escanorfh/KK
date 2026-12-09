import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Loader2, FolderKanban } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { getApiError } from "@/lib/api";
import toast from "react-hot-toast";

export default function ProjectSelectionPage() {
  const { token, activeProjectId, availableProjects, isProjectOptionsLoading, selectProject, pendingParentId, chooseParent } = useAuth();
  const navigate = useNavigate();
  const [submittingId, setSubmittingId] = useState<number | null>(null);

  if (!token) return <Navigate to="/login" replace />;
  if (activeProjectId) return <Navigate to="/dashboard" replace />;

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

  // تجميع المشاريع
  const roots = availableProjects.filter((p) => !p.parentProjectId);
  const children = pendingParentId ? availableProjects.filter((p) => p.parentProjectId === pendingParentId) : [];
  const parent = availableProjects.find((p) => p.id === pendingParentId);
  const getChildren = (parentId: number) => availableProjects.filter((p) => p.parentProjectId === parentId);

  const loading = isProjectOptionsLoading || availableProjects.length === 0;

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-4xl">
        <div className="text-center mb-8">
          <h1 className="text-2xl font-extrabold text-slate-800">EFMS</h1>
        </div>

        <div className="bg-white rounded-2xl shadow-xl p-6">
          <h2 className="text-lg font-bold text-slate-800 mb-1">
            {pendingParentId ? `مشاريع «${parent?.name}»` : "اختر المشروع"}
          </h2>

          {loading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 className="animate-spin text-slate-400" />
            </div>
          ) : (
            <>
              {pendingParentId && (
                <button
                  onClick={() => chooseParent(null)}
                  className="text-xs font-bold text-primary-700 hover:underline mb-4"
                >
                  ← العودة للقائمة الرئيسية
                </button>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(pendingParentId ? children : roots).map((p) => {
                  const pChildren = getChildren(p.id);
                  const isParent = pChildren.length > 0;
                  
                  // عند التجميع، نأخذ اسم أول ابن لو كان المشروع الرئيسي
                  const displayName = isParent && pChildren.length > 0 ? pChildren[0].name : p.name;

                  return (
                    <button
                      key={p.id}
                      onClick={() => (isParent ? chooseParent(p.id) : handleSelect(p.id))}
                      className="text-start rounded-xl border border-slate-200 bg-white px-5 py-4 transition-all hover:border-primary-500 hover:shadow-lg"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-primary-50 text-primary-700 flex items-center justify-center">
                          <FolderKanban size={20} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-800 truncate">{displayName}</div>
                          {isParent && <div className="text-[10px] text-primary-600 font-bold mt-1">يحتوي على {pChildren.length} مشاريع</div>}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
