import axios, { type AxiosRequestConfig, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import type { ApiError } from "@/types";
import { apiBase } from "@/lib/serverUrl";
import { clearKv, kvGet, kvSet } from "@/lib/offline/db";

let isTransitioningSession = false;
let kvClearPromise: Promise<void> | null = null;

// ── Active Project Context — Phase B ──
let currentActiveProjectId: number | null = null;
let activeProjectEpoch = 0;

export function getActiveProjectContext(): { projectId: number | null; epoch: number } {
  return { projectId: currentActiveProjectId, epoch: activeProjectEpoch };
}

export function setActiveProjectId(id: number | null): void {
  currentActiveProjectId = id;
}

/** يُستدعى عند اختيار/تبديل/مسح المشروع — يرفع Epoch فيُرفض الطلبات القديمة نسبيًا */
export function beginActiveProjectChange(): void {
  activeProjectEpoch += 1;
}

function isProjectAuthExempt(url?: string): boolean {
  if (!url) return true;
  return url.includes("/auth/login") || url.includes("/auth/me") || url.includes("/cron") || url.includes("/health");
}

export async function safeClearKvCoordinated(): Promise<void> {
  if (!kvClearPromise) {
    kvClearPromise = clearKv().catch((err) => {
      console.error("KV cache clear failed safely:", err);
    }).finally(() => {
      kvClearPromise = null;
    });
  }
  return kvClearPromise;
}

/** قراءة آمنة مشروع-scoped: تُرفض (STALE_PROJECT_CONTEXT) إن انتهى epoch السياق قبل اكتمال الطلب — تمنع نتائج المشروع القديم من تحديث State */
export async function getProjectScoped<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const res = await api.get<T>(url, config);
  const cfg = res.config as InternalAxiosRequestConfig & {
    projectContext?: { projectId: number | null; epoch: number };
  };
  if (!cfg.projectContext || cfg.projectContext.epoch !== activeProjectEpoch) {
    throw Object.assign(new Error("STALE_PROJECT_CONTEXT"), { code: "STALE_PROJECT_CONTEXT" });
  }
  return res.data;
}

export async function handleSessionTransition(reason: "401" | "logout" | "switch"): Promise<void> {
  if (isTransitioningSession) return;
  isTransitioningSession = true;

  try {
    // 1. إيقاف وقفل الـ Outbox وبوابة العمليات فوراً
    const { lockOutboxWorker, beginSessionCoordinationLock } = await import("@/lib/offline/queue");
    lockOutboxWorker();
    await beginSessionCoordinationLock();

    // 2. إزالة بيانات الجلسة من التخزين المحلي
    localStorage.removeItem("efms_token");
    localStorage.removeItem("efms_user");
    localStorage.removeItem("efms_active_project");

    // 3. تنظيف كاش القراءة بشكل منسق مع حماية من الفشل
    await safeClearKvCoordinated();

    if (reason === "401" && window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
  } finally {
    isTransitioningSession = false;
  }
}

export const api = axios.create({
  baseURL: apiBase(),
});

// ── Electron transport: كل طلبات Axios تمر عبر Main Process (fetch-data) ──
// من غيره كانت طلبات Renderer من أصل http://127.0.0.1 بتفشل CORS على Vercel
// فتُحفظ العمليات في Outbox ولا تُرسل أبداً («مش بيبعت الdata»).
function electronAdapter(config: InternalAxiosRequestConfig): Promise<unknown> {
  const electronAPI = (window as unknown as { electronAPI?: { fetch?: (url: string, options: Record<string, unknown>) => Promise<unknown> } }).electronAPI;
  if (!electronAPI?.fetch) return Promise.reject(new Error("electronAPI.fetch غير متاح"));
  const base = (config.baseURL || "").replace(/\/+$/, "");
  const path = config.url?.startsWith("/") ? config.url : `/${config.url ?? ""}`;
  const fullUrl = `${base}${path}`;
  const query = new URLSearchParams();
  if (config.params) {
    for (const [k, v] of Object.entries(config.params as Record<string, unknown>)) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach((item) => query.append(k, String(item)));
      else query.append(k, String(v));
    }
  }
  const urlWithQuery = query.toString() ? `${fullUrl}?${query}` : fullUrl;
  const headers: Record<string, string> = {};
  const cfgHeaders = config.headers as unknown as { toJSON?: () => Record<string, unknown>; [k: string]: unknown } | undefined;
  const rawHeaders = cfgHeaders?.toJSON ? cfgHeaders.toJSON() : (cfgHeaders ?? {});
  for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
    if (v !== undefined && v !== null) headers[k] = String(v);
  }
  let data: unknown;
  if (typeof config.data === "string" && config.data) {
    try { data = JSON.parse(config.data); } catch { data = config.data; }
  } else if (config.data !== undefined && config.data !== null && config.data !== "") {
    data = config.data;
  }
  return electronAPI.fetch(urlWithQuery, {
    method: (config.method || "GET").toUpperCase(),
    headers,
    data,
    responseType: config.responseType,
  }).then((result: unknown) => {
    const r = result as { __efmsHttp?: boolean; status?: number; statusText?: string; headers?: Record<string, string>; data?: unknown; _blob?: boolean };
    if (!r || r.__efmsHttp !== true) {
      return { data: result, status: 200, statusText: "OK", headers: {}, config } as never;
    }
    const status = r.status ?? 200;
    let respData: unknown = r.data;
    if (r._blob && typeof r.data === "string") {
      const binary = atob(r.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      respData = new Blob([bytes]) as unknown;
    }
    const response = { data: respData, status, statusText: r.statusText || "", headers: r.headers || {}, config };
    if (status >= 200 && status < 300) return response as never;
    const err = new Error(`Request failed with status code ${status}`) as Error & { response?: unknown; config?: unknown };
    err.response = response;
    err.config = config;
    throw err;
  });
}

if (typeof window !== "undefined" && ((window as unknown as { electronAPI?: unknown }).electronAPI)) {
  api.defaults.adapter = electronAdapter as never;
}

/** مفتاح الكاش بدون أصل السيرفر: تغيير عنوان السيرفر (مثلاً IP الشبكة) لا يُهدر البيانات المخزّنة */
function cacheKey(config: Pick<InternalAxiosRequestConfig, "url" | "params">) {
  const url = (config.url || "").replace(/^https?:\/\/[^/]+/, "");
  return `${url}?${JSON.stringify(config.params ?? {})}`;
}

function isCacheableGet(config: InternalAxiosRequestConfig) {
  const url = config.url || "";
  return (
    config.method === "get" &&
    (config.responseType ?? "json") === "json" &&
    !url.includes("/export") &&
    !url.includes("/health")
  );
}

api.interceptors.request.use((config) => {
  // Electron: السيرفر البعيد افتراضياً إلا إن فُعِّل وضع SQLite المحلي صراحة (EFMS_DESKTOP_SQLITE=1 → preload يضبط localhost)
  const isElectron = !!(window as any).electronAPI || !!window.process?.versions?.electron;
  if (isElectron) {
    const stored = (localStorage.getItem("efms_server_url") || "").trim().replace(/\/+$/, "");
    const isLocalStored = /^https?:\/\/localhost(:\d+)?$/i.test(stored);
    // preload يضبط localhost:5000 فقط عند تفعيل الوضع المحلي؛ في الوضع الافتراضي نمسحه ونوجّه للسيرفر المنشور
    if (!stored || isLocalStored) {
      try { localStorage.removeItem("efms_server_url"); } catch {}
      config.baseURL = isLocalStored && (window as any).__EFMS_LOCAL_SQLITE__ ? "http://localhost:5000/api" : "https://efms-kk.vercel.app/api";
    } else {
      config.baseURL = `${stored}/api`;
    }
  } else {
    config.baseURL = apiBase() || "/api";
  }
  const token = localStorage.getItem("efms_token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const cfg = config as InternalAxiosRequestConfig & {
    projectContext?: { projectId: number | null; epoch: number };
  };
  const ctx = getActiveProjectContext();
  cfg.projectContext = { projectId: ctx.projectId, epoch: ctx.epoch };
  if (!isProjectAuthExempt(config.url)) {
    if (ctx.projectId != null) {
      config.headers.set?.("X-Active-Project-Id", String(ctx.projectId));
    }
    config.headers.set?.("X-Project-Epoch", String(ctx.epoch));
  }
  // Phase B: رفض الطلبات التي تنتمي لسياق مشروع انتهت (epoch تغيّر) قبل الإرسال
  if (cfg.projectContext && cfg.projectContext.epoch !== activeProjectEpoch) {
    return Promise.reject(
      Object.assign(new Error("STALE_PROJECT_CONTEXT"), { code: "STALE_PROJECT_CONTEXT" })
    );
  }
  return config;
});

api.interceptors.response.use(
  (res) => {
    const cfg = res.config as InternalAxiosRequestConfig & {
      projectContext?: { projectId: number | null; epoch: number };
    };
    if (isCacheableGet(res.config)) {
      // Phase B: لا نكتب في الكاش استجابة من مشروع انتهت سياقه
      if (!cfg.projectContext || cfg.projectContext.epoch === activeProjectEpoch) {
        void kvSet(cacheKey(res.config), res.data).catch(() => undefined);
      }
    }
    return res;
  },
  async (error) => {
    const status = error.response?.status;
    if (status === 401 && !error.config?.url?.includes("/auth/login")) {
      await handleSessionTransition("401");
    }

    // بدون اتصال: نخدم آخر نسخة مخزّنة من نفس الطلب
    if (!error.response && error.config && isCacheableGet(error.config)) {
      const hit = await kvGet(cacheKey(error.config)).catch(() => undefined);
      if (hit) {
        return {
          data: hit.data,
          status: 200,
          statusText: "offline-cache",
          headers: {},
          config: error.config,
          request: error.request,
        } as AxiosResponse;
      }
    }

    return Promise.reject(error);
  }
);

/** فشل شبكة (مفيش اتصال أو السيرفر واقع) — مش رفض من السيرفر */
export function isOfflineError(err: unknown): boolean {
  const e = err as { response?: unknown; code?: string } | null;
  return !!e && !e.response;
}

export function getApiError(err: unknown): string {
  const e = err as { response?: { data?: ApiError | string }; code?: string };
  if ((e as { code?: string })?.code === "STALE_PROJECT_CONTEXT") {
    return "انتهى سياق المشروع — يرجى اختيار مشروع جديد ثم إعادة المحاولة";
  }
  if (!e?.response) {
    return "لا يوجد اتصال بالسيرفر — تعذّرت العملية الآن. بيانات النماذج تُحفظ محليًا وتُزامَن تلقائيًا عند عودة الاتصال";
  }
  const data = e.response.data;
  if (typeof data === "string") {
    return "تعذّر الاتصال بالسيرفر — تأكد من عنوان السيرفر في «حالة الاتصال»";
  }
  return data?.message || "حدث خطأ غير متوقع";
}

export function getApiFieldErrors(err: unknown): Record<string, string[]> {
  const e = err as { response?: { data?: ApiError } };
  return e?.response?.data?.errors || {};
}

export default api;
