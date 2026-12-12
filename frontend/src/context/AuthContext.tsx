import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Project, User } from "@/types";
import {
  lockOutboxWorker,
  unlockOutboxWorker,
  waitForInitialOutboxLoad,
  flushOutbox,
  beginSessionCoordinationLock,
  releaseSessionCoordinationLock,
  clearOutbox,
} from "@/lib/offline/queue";
import { listOutbox, clearKv } from "@/lib/offline/db";
import {
  handleSessionTransition,
  safeClearKvCoordinated,
  setActiveProjectId as setActiveProjectModuleId,
  beginActiveProjectChange,
} from "@/lib/api";
import { projectOptions } from "@/services/projects";

const ACTIVE_PROJECT_KEY = "efms_active_project";

interface AuthContextValue {
  token: string | null;
  user: User | null;
  activeProjectId: number | null;
  activeProjectName: string | null;
  availableProjects: Project[];
  /** مشروع أب اختاره المستخدم وله مشاريع داخلية — يُستخدم لعرض شاشة الاختيار الثانية */
  pendingParentId: number | null;
  chooseParent: (parentId: number | null) => void;
  isProjectOptionsLoading: boolean;
  selectProject: (projectId: number) => Promise<void>;
  switchProject: (projectId: number) => Promise<void>;
  clearActiveProject: () => void;
  login: (token: string, user: User) => Promise<void>;
  logout: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // بيانات جلسة تالفة قد تكون مخزّنة كنص "undefined"/"null" أو JSON غير صالح: نعاملها كجلسة منتهية بدل انهيار الـ render بالكامل (نفس حماية getCurrentAuthUser في queue.ts). لا نكتب على التخزين.
  const [token, setToken] = useState<string | null>(() => {
    const raw = localStorage.getItem("efms_token");
    return raw && raw !== "undefined" && raw !== "null" ? raw : null;
  });
  const [user, setUser] = useState<User | null>(() => {
    try {
      const raw = localStorage.getItem("efms_user");
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  });

  // ── Active Project Context (Phase B) ──
  const [activeProjectId, setActiveProjectIdState] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(ACTIVE_PROJECT_KEY);
      const parsed = raw ? (JSON.parse(raw) as { id?: number }) : null;
      return parsed?.id ?? null;
    } catch {
      return null;
    }
  });
  const [activeProjectName, setActiveProjectName] = useState<string | null>(() => {
    try {
      const raw = localStorage.getItem(ACTIVE_PROJECT_KEY);
      const parsed = raw ? (JSON.parse(raw) as { name?: string }) : null;
      return parsed?.name ?? null;
    } catch {
      return null;
    }
  });
  const [availableProjects, setAvailableProjects] = useState<Project[]>([]);
  const [pendingParentId, setPendingParentId] = useState<number | null>(null);
  const chooseParent = (parentId: number | null) => setPendingParentId(parentId);
  const [isProjectOptionsLoading, setIsProjectOptionsLoading] = useState(false);

  // تحميل المشاريع المتاحة حسب الدور (backend هو المصدر النهائي للصلاحية)
  useEffect(() => {
    let cancelled = false;
    if (!token || !user) {
      setAvailableProjects([]);
      return;
    }
    setIsProjectOptionsLoading(true);
    (async () => {
      try {
        // جميع الأدوار (بما فيها GPS/ADMIN/USER) تجلب المشاريع من السيرفر مباشرة — لا اعتماد على localStorage
        const opts = await projectOptions();
        if (!cancelled) setAvailableProjects(opts.map((p) => ({ id: p.id, code: p.code ?? null, name: p.name, parentProjectId: (p as { parentProjectId?: number | null }).parentProjectId ?? null })));
      } catch (err) {
        // انقطاع النت أو خطأ السيرفر: لا نعرض بيانات محلية قديمة، بل نفرغ القائمة ونوقف التحميل
        if (!cancelled) {
          setAvailableProjects([]);
          console.error("[AuthContext] فشل تحميل المشاريع من السيرفر:", err);
        }
      } finally {
        if (!cancelled) setIsProjectOptionsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, user]);

  // التحقق من صحة المشروع المحفوظ بعد Refresh (إن لم يعد ضمن المشاريع المتاحة)
  useEffect(() => {
    if (activeProjectId == null) return;
    if (!token || !user) {
      clearActiveProject();
      return;
    }
    if (isProjectOptionsLoading) return;
    const found = availableProjects.some((p) => p.id === activeProjectId);
    if (!found) clearActiveProject();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, availableProjects, isProjectOptionsLoading, token, user]);

  // USER بمشروع واحد بالضبط: يُختار تلقائيًا — لا يرى شاشة الاختيار إطلاقًا
  useEffect(() => {
    if (!token || !user || isProjectOptionsLoading) return;
    if (user.role !== "USER") return;
    if (activeProjectId != null) return;
    if (availableProjects.length === 1) {
      void selectProject(availableProjects[0].id).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, user, isProjectOptionsLoading, availableProjects, activeProjectId]);

  const selectProject = async (projectId: number): Promise<void> => {
    const found = availableProjects.some((p) => p.id === projectId);
    if (!found) {
      throw new Error("PROJECT_NOT_AUTHORIZED");
    }
    // اختيار مشروع أب له مشاريع داخلية → لا يُفعّل، بل يُفتح اختيار من المستوى الثاني
    const hasChildren = availableProjects.some((p) => p.parentProjectId === projectId);
    if (hasChildren) {
      setPendingParentId(projectId);
      return;
    }
    setPendingParentId(null);
    setActiveProjectModuleId(projectId);
    setActiveProjectIdState(projectId);
    const proj = availableProjects.find((p) => p.id === projectId) ?? null;
    setActiveProjectName(proj?.name ?? null);
    localStorage.setItem(ACTIVE_PROJECT_KEY, JSON.stringify({ id: projectId, name: proj?.name ?? "" }));
    beginActiveProjectChange();
    await safeClearKvCoordinated();
  };

  const switchProject = async (projectId: number): Promise<void> => {
    await selectProject(projectId);
  };

  const clearActiveProject = (): void => {
    setActiveProjectModuleId(null);
    setActiveProjectIdState(null);
    setActiveProjectName(null);
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
    beginActiveProjectChange();
  };

  const login = async (newToken: string, newUser: User): Promise<void> => {
    // قفل المعالجة مؤقتاً أثناء التبديل
    lockOutboxWorker();

    try {
      await safeClearKvCoordinated();
      clearActiveProject();
      localStorage.setItem("efms_token", newToken);
      localStorage.setItem("efms_user", JSON.stringify(newUser));
      setToken(newToken);
      setUser(newUser);
    } finally {
      unlockOutboxWorker();
      void flushOutbox();
    }
  };

  const logout = async (): Promise<boolean> => {
    await beginSessionCoordinationLock();

    try {
      await waitForInitialOutboxLoad();
      const authoritativeItems = await listOutbox();

      if (authoritativeItems.length > 0) {
        releaseSessionCoordinationLock();
        return false;
      }

      await handleSessionTransition("logout");
      setActiveProjectModuleId(null);
      setActiveProjectIdState(null);
      setActiveProjectName(null);

      // مسح كاش IndexedDB و localStorage تماماً لمنع عرض بيانات محلية قديمة بعد الخروج
      await clearKv();
      await clearOutbox();
      localStorage.removeItem("efms_active_project");

      return true;
    } catch (err) {
      console.error("Logout check failed safely:", err);
      releaseSessionCoordinationLock();
      return false;
    }
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        activeProjectId,
        activeProjectName,
        availableProjects,
        pendingParentId,
        chooseParent,
        isProjectOptionsLoading,
        selectProject,
        switchProject,
        clearActiveProject,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
