import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Project, User } from "@/types";
import {
  lockOutboxWorker,
  unlockOutboxWorker,
  waitForInitialOutboxLoad,
  flushOutbox,
  beginSessionCoordinationLock,
  releaseSessionCoordinationLock,
} from "@/lib/offline/queue";
import { listOutbox } from "@/lib/offline/db";
import {
  handleSessionTransition,
  isOfflineError,
  getApiError,
  safeClearKvCoordinated,
  setActiveProjectId as setActiveProjectModuleId,
  beginActiveProjectChange,
} from "@/lib/api";
import { projectOptions } from "@/services/projects";

const ACTIVE_PROJECT_KEY = "efms_active_project";

type ProjectsSource = "server" | "cache" | null;

interface AuthContextValue {
  token: string | null;
  user: User | null;
  activeProjectId: number | null;
  activeProjectName: string | null;
  availableProjects: Project[];
  isProjectOptionsLoading: boolean;
  projectsLoading: boolean;
  projectsError: string | null;
  projectsSource: ProjectsSource;
  refreshProjects: () => Promise<void>;
  selectProject: (projectId: number) => Promise<void>;
  switchProject: (projectId: number) => Promise<void>;
  clearActiveProject: () => void;
  availableSectors: { id: number; name: string }[];
  activeSectorId: number | null;
  selectSector: (id: number | null) => void;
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
  const [availableSectors, setAvailableSectors] = useState<{ id: number; name: string }[]>([]);
  const [activeSectorId, setActiveSectorId] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem("efms_active_sector");
      return raw ? (JSON.parse(raw) as { id?: number }).id ?? null : null;
    } catch {
      return null;
    }
  });
  const selectSector = (id: number | null) => {
    setActiveSectorId(id);
    if (id == null) localStorage.removeItem("efms_active_sector");
    else localStorage.setItem("efms_active_sector", JSON.stringify({ id }));
  };
  const [isProjectOptionsLoading, setIsProjectOptionsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectsSource, setProjectsSource] = useState<ProjectsSource>(null);
  const projectsReqId = useRef(0);
  // مراجع للقيم الثابتة داخل callbacks كي لا تعتمد update/store على إعادة إنشاء الدوال
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const userRef = useRef(user);
  userRef.current = user;

  const clearActiveProject = useCallback((): void => {
    setActiveProjectModuleId(null);
    setActiveProjectIdState(null);
    setActiveProjectName(null);
    localStorage.removeItem(ACTIVE_PROJECT_KEY);
    beginActiveProjectChange();
  }, []);

  useEffect(() => {
    setAvailableSectors(user?.sectors ?? []);
  }, [user]);

  /** تحديث نسخة المستخدم المخزّنة (state + localStorage) بقائمة المشاريع الفعلية من الخادم */
  const syncStoredUserProjects = useCallback((mapped: Project[]): void => {
    const current = userRef.current;
    if (!current) return;
    const next: User = { ...current, projects: mapped.map((p) => ({ id: p.id, name: p.name })) };
    userRef.current = next;
    setUser(next);
    try {
      localStorage.setItem("efms_user", JSON.stringify(next));
    } catch {
      // التخزين ممتلئ/محظور: يبقى الـ state محدّثاً على أي حال
    }
  }, []);

  /**
   * جلب المشاريع من الخادم لكل الأدوار (الخادم يقيّدها بـ scope).
   * عند فشل شبكة فقط: fallback لآخر قائمة مخزّنة في الجلسة مع وسم المصدر "cache".
   * أي خطأ آخر: projectsError صريح (لا ابتلاع صامت)، والقائمة فارغة.
   */
  const loadProjects = useCallback(async (): Promise<void> => {
    if (!token) return;
    const reqId = ++projectsReqId.current;
    setIsProjectOptionsLoading(true);
    setProjectsError(null);
    try {
      const opts = await projectOptions();
      if (reqId !== projectsReqId.current) return; // طلب أحدث بدأ — تجاهل النتيجة القديمة
      const mapped: Project[] = opts.map((p) => ({ id: p.id, code: p.code ?? null, name: p.name }));
      setAvailableProjects(mapped);
      setProjectsSource("server");
      syncStoredUserProjects(mapped);
      const active = activeProjectIdRef.current;
      if (active != null && !mapped.some((p) => p.id === active)) {
        clearActiveProject();
      }
    } catch (err) {
      if (reqId !== projectsReqId.current) return;
      console.error("[auth] failed to load projects", err);
      const cached: Project[] = (userRef.current?.projects ?? []).map((p) => ({
        id: p.id,
        code: null,
        name: p.name,
      }));
      if (isOfflineError(err) && cached.length > 0) {
        setAvailableProjects(cached);
        setProjectsSource("cache");
        setProjectsError(null);
      } else if (isOfflineError(err)) {
        // انقطاع شبكة ولا توجد قائمة مخزّنة: الحالة تُعرض كخطأ قابل لإعادة المحاولة
        setAvailableProjects([]);
        setProjectsSource(null);
        setProjectsError(getApiError(err));
      } else {
        setAvailableProjects([]);
        setProjectsSource(null);
        setProjectsError(getApiError(err));
      }
    } finally {
      if (reqId === projectsReqId.current) setIsProjectOptionsLoading(false);
    }
  }, [token, clearActiveProject, syncStoredUserProjects]);

  // الجلسة: بدون جلسة تُفرَّغ القائمة فوراً؛ مع جلسة تُجلب المشاريع من الخادم
  useEffect(() => {
    if (!token || !user) {
      setAvailableProjects([]);
      setProjectsSource(null);
      setProjectsError(null);
      return;
    }
    void loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, user?.id]);

  const refreshProjects = useCallback(async (): Promise<void> => {
    await loadProjects();
  }, [loadProjects]);

  const selectProject = async (projectId: number): Promise<void> => {
    const found = availableProjects.some((p) => p.id === projectId);
    if (!found) {
      throw new Error("PROJECT_NOT_AUTHORIZED");
    }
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

  const login = async (newToken: string, newUser: User): Promise<void> => {
    // قفل المعالجة مؤقتاً أثناء التبديل
    lockOutboxWorker();

    try {
      await safeClearKvCoordinated();
      clearActiveProject();
      localStorage.setItem("efms_token", newToken);
      localStorage.setItem("efms_user", JSON.stringify(newUser));
      // موعد الجلب التالي مرتبط بهوية الجلسة الجديدة
      projectsReqId.current++;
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
        isProjectOptionsLoading,
        projectsLoading: isProjectOptionsLoading,
        projectsError,
        projectsSource,
        refreshProjects,
        selectProject,
        switchProject,
        clearActiveProject,
        availableSectors,
        activeSectorId,
        selectSector,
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
