const SERVER_URL_KEY = "efms_server_url";

/** عنوان السيرفر كما أدخله المستخدم، بلا شرطة أخيرة وبلا /api */
export function getServerUrl(): string {
  return (localStorage.getItem(SERVER_URL_KEY) || "").trim().replace(/\/+$/, "");
}

/** قيمة فارغة تعني العودة لنفس الأصل (الاستضافة) */
export function setServerUrl(url: string) {
  const clean = normalizeServerUrl(url);
  if (clean) localStorage.setItem(SERVER_URL_KEY, clean);
  else localStorage.removeItem(SERVER_URL_KEY);
}

export function normalizeServerUrl(url: string): string {
  let v = url.trim().replace(/\/+$/, "");
  if (!v) return "";
  if (!/^https?:\/\//i.test(v)) v = `http://${v}`;
  return v.replace(/\/api$/i, "");
}

function isLocalHostname(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/** بادئة الـAPI: إعداد المستخدم ← متغيّر البناء ← نفس الأصل (منشور) / localhost (تطوير محلي) */
export function apiBase(): string {
  const host = window.location.hostname || "";
  const stored = getServerUrl();
  // عنوان localhost مخزّن من تجربة تطوير سابقة لا يُحترم على دومين منشور —
  // كان يوجّه طلبات النسخة المنشورة إلى جهاز المطوّر (CORS + ERR_FAILED)
  if (stored && !(isLocalHostname(hostnameOf(stored)) && !isLocalHostname(host))) {
    return `${stored}/api`;
  }
  const env = import.meta.env.VITE_API_BASE_URL;
  if (env) return normalizeServerUrl(env) + "/api";
  // الدومين المنشور: نفس الأصل — vercel.json يحوّل /api/* إلى خدمة الـbackend.
  // التطوير المحلي (Vite على localhost): الـbackend يعمل على localhost:5000.
  // Electron: مُعترض api.ts يفرض localhost:5000 دائمًا.
  if (isLocalHostname(host)) return "http://localhost:5000/api";
  return "/api";
}

export function apiRoot(): string {
  return getServerUrl() || window.location.origin;
}
