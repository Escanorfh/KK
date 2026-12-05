export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

declare global {
  interface Window {
    desktop?: any;
  }
}

export function isDesktop(): boolean {
  return typeof window !== "undefined" && Boolean(window.desktop?.isDesktop);
}

function normalizePermit(p: any) {
  if (!p) return p;
  // Ensure web components can read both snake_case (server) and local shape
  return {
    ...p,
    permit_number: p.permit_number ?? p.permitNumber,
    permit_date: p.permit_date ?? p.permitDate,
    project_id: p.project_id ?? p.projectId,
    sector_id: p.sector_id ?? p.sectorId,
    requesting_entity_id: p.requesting_entity_id ?? p.requestingEntityId,
    sector_text: p.sector_text ?? p.sectorText ?? null,
    requesting_entity_text: p.requesting_entity_text ?? p.requestingEntityText ?? null,
    project_text: p.project_text ?? p.projectText ?? null,
    created_at: p.created_at ?? p.createdAt,
    updated_at: p.updated_at ?? p.updatedAt,
    deleted_at: p.deleted_at ?? p.deletedAt,
    created_by_user_id: p.created_by_user_id ?? p.createdByUserId,
    updated_by_user_id: p.updated_by_user_id ?? p.updatedByUserId,
    version: p.version ?? p.server_version ?? p.base_server_version ?? 1,
    sync_state: p.sync_state ?? p.syncState,
    last_sync_error: p.last_sync_error ?? p.lastSyncError,
    items: Array.isArray(p.items) ? p.items.map((it: any) => ({
      ...it,
      item_name: it.item_name ?? it.itemName,
      unit_id: it.unit_id ?? it.unitId,
      unit_text: it.unit_text ?? it.unitText,
      line_number: it.line_number ?? it.lineNumber,
      permit_id: it.permit_id ?? it.permitId,
    })) : p.items,
  };
}

async function desktopFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || "GET").toUpperCase();
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const body = init.body && !isForm ? JSON.parse(String(init.body)) : undefined;
  const d = window.desktop;

  // Auth
  if (path === "/api/auth/me" && method === "GET") {
    const session = await d.auth.getSession();
    if (!session?.user) throw new ApiError(401, "UNAUTHORIZED", "يجب تسجيل الدخول للوصول إلى هذا المورد");
    return { user: session.user, session: { id: "local", expiresAt: null }, device: { deviceUuid: session.deviceUuid } } as T;
  }
  if (path === "/api/auth/login" && method === "POST") {
    const res = await serverFetch<any>(path, init);
    if (res?.token) {
      await d.auth.setSession({ token: res.token, user: res.user, device: res.device });
    }
    return res as T;
  }
  if (path === "/api/auth/logout" && method === "POST") {
    try { await serverFetch<any>(path, init); } catch {}
    await d.auth.clearSession();
    return { ok: true } as T;
  }

  // Free-text suggestion cache is a server-only endpoint; the local SQLite
  // store has no equivalent and the UI degrades gracefully when offline.
  if (path === "/api/permits/text-values" && method === "GET") {
    return serverFetch<T>(path, init);
  }

  // Permits
  const permitMatch = path.match(/^\/api\/permits\/([^/?]+)(\/audit)?(?:\?.*)?$/);
  if (path.startsWith("/api/permits") && method === "GET" && !permitMatch) {
    const u = new URL(path, "http://local");
    const filters = Object.fromEntries(u.searchParams.entries());
    const res = await d.permits.list(filters);
    return { ...res, data: (res.data ?? []).map(normalizePermit) } as T;
  }
  if (permitMatch && !permitMatch[2] && method === "GET") {
    const res = await d.permits.get(permitMatch[1]);
    if (!res) throw new ApiError(404, "NOT_FOUND", "السجل غير موجود");
    return { data: normalizePermit(res) } as T;
  }
  if (path === "/api/permits" && method === "POST") {
    const res = await d.permits.create(body);
    return { data: normalizePermit(res.permit ?? res.data ?? res) } as T;
  }
  if (permitMatch && !permitMatch[2] && method === "PUT") {
    const res = await d.permits.update(permitMatch[1], body);
    return { data: normalizePermit(res.permit ?? res.data ?? res) } as T;
  }
  if (permitMatch && !permitMatch[2] && method === "DELETE") {
    await d.permits.remove(permitMatch[1]);
    return { data: { ok: true } } as T;
  }
  if (permitMatch && permitMatch[2] && method === "GET") {
    try { return await serverFetch<T>(path, init); } catch { return { data: [] } as T; }
  }

  // Reference data reads from local cache in desktop
  const refMatch = path.match(/^\/api\/reference-data\/(projects|sectors|requesting-entities|units)(?:\/([^/?]+))?(?:\?.*)?$/);
  if (refMatch && method === "GET") {
    const rawKind = refMatch[1] ?? "";
    const key = rawKind === "requesting-entities" ? "requesting_entities" : rawKind;
    const res = await d.refData.list(key);
    const data = (res.data ?? []).filter((r: any) => r.is_active === 1 || r.is_active === true).map((r: any) => ({
      id: r.id, name: r.name, is_active: Boolean(r.is_active), deleted_at: r.deleted_at,
    }));
    return { data } as T;
  }
  if (refMatch && (method === "POST" || method === "PUT" || method === "DELETE")) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      throw new ApiError(503, "OFFLINE", "إدارة البيانات المرجعية غير متاحة بدون اتصال. أعد الاتصال ثم حاول مرة أخرى.");
    }
    return serverFetch<T>(path, init);
  }

  // Sync endpoints
  if (path === "/api/sync/status" && method === "GET") return d.sync.status() as Promise<T>;
  if (path === "/api/sync/now" && method === "POST") return d.sync.now() as Promise<T>;
  if (path === "/api/sync/conflicts" && method === "GET") return d.conflicts.list() as Promise<T>;

  // Excel & Reports - prefer server when online for central history/aggregation; use local when offline.
  const online = typeof navigator !== "undefined" ? navigator.onLine : true;
  if (path.startsWith("/api/excel/") || path.startsWith("/api/reports/")) {
    if (online) {
      try { return await serverFetch<T>(path, init); } catch (e) { /* fall through to local if network fails */ }
    }
    if (path === "/api/excel/template" && method === "GET") {
      const r = await d.excel.template();
      return { __base64: r.base64, __fileName: r.fileName } as T;
    }
    if (path === "/api/excel/import/preview" && method === "POST" && isForm) {
      const fd = init.body as FormData;
      const file = fd.get("file") as File | null;
      if (!file) throw new ApiError(400, "FILE_REQUIRED", "ملف الإكسل مطلوب");
      const operationId = String(fd.get("operationId") || crypto.randomUUID());
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const b64 = btoa(bin);
      return d.excel.preview({ fileName: file.name, fileBase64: b64, operationId }) as Promise<T>;
    }
    if (path === "/api/excel/import/commit" && method === "POST" && isForm) {
      const fd = init.body as FormData;
      const file = fd.get("file") as File | null;
      if (!file) throw new ApiError(400, "FILE_REQUIRED", "ملف الإكسل مطلوب");
      const operationId = String(fd.get("operationId") || "");
      const mode = String(fd.get("mode") || "");
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const b64 = btoa(bin);
      return d.excel.commit({ fileName: file.name, fileBase64: b64, operationId, mode }) as Promise<T>;
    }
    if (path.startsWith("/api/excel/import/history") && method === "GET") {
      return d.excel.history() as Promise<T>;
    }
    if (path.startsWith("/api/excel/export/permits") && method === "GET") {
      const u = new URL(path, "http://local");
      const filters = Object.fromEntries(u.searchParams.entries());
      const r = await d.excel.export(filters);
      return { __base64: r.base64, __fileName: r.fileName } as T;
    }
    if (path.startsWith("/api/reports/permits") && method === "GET") {
      const u = new URL(path, "http://local");
      const filters = Object.fromEntries(u.searchParams.entries());
      return d.reports.permits(filters) as Promise<T>;
    }
    if (!online) throw new ApiError(503, "OFFLINE", "هذه العملية تتطلب اتصالاً بالخادم أو غير مدعومة محليًا حاليًا.");
  }

  // fallback to server
  return serverFetch<T>(path, init);
}

async function serverFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (init.body && !headers.has("Content-Type") && !isForm) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    // Use same-origin relative URLs only in the browser on non-localhost Vercel deployments (Preview + Production).
    // Server-side (SSR), localhost, and Electron/Desktop keep absolute API_BASE to avoid breaking fetch in Node.js.
    const isServer = typeof window === "undefined";
    const isLocalhost = API_BASE.includes("localhost") || API_BASE.includes("127.0.0.1");
    const isDesktop = typeof window !== "undefined" && Boolean((window as any).desktop?.isDesktop);
    const url = (isServer || isLocalhost || isDesktop) ? `${API_BASE}${path}` : path;
    res = await fetch(url, { ...init, headers, credentials: "include" });
  } catch {
    throw new ApiError(503, "NETWORK_ERROR", "تعذر الاتصال بالخادم. تحقق من الاتصال وحاول مرة أخرى.");
  }
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("spreadsheetml") || contentType.includes("application/octet-stream")) {
    if (!res.ok) throw new ApiError(res.status, "DOWNLOAD_ERROR", "تعذر تنزيل الملف");
    const blob = await res.blob();
    return { __blob: blob, __fileName: parseFileName(res.headers.get("content-disposition")) } as T;
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(
      res.status,
      "INVALID_JSON",
      res.status >= 500
        ? "الخادم أعاد رسالة خطأ غير صالحة. أعد المحاولة أو تحقق من الاتصال."
        : "استجابة غير صالحة من الخادم. حاول مرة أخرى.",
      text.slice(0, 300)
    );
  }
  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(res.status, err?.code ?? "UNKNOWN_ERROR", err?.message ?? "حدث خطأ غير متوقع", err?.details);
  }
  return data as T;
}

function parseFileName(cd: string | null): string {
  if (!cd) return "export.xlsx";
  const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="?([^";]+)"?/i);
  if (m?.[1]) try { return decodeURIComponent(m[1]); } catch { return m[1]; }
  return "export.xlsx";
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function apiDownload(path: string): Promise<void> {
  const res: any = await apiFetch<any>(path);
  if (res?.__blob) {
    triggerDownload(res.__blob, res.__fileName || "export.xlsx");
    return;
  }
  if (res?.__base64) {
    const bin = atob(res.__base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    triggerDownload(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), res.__fileName || "export.xlsx");
    return;
  }
  throw new ApiError(500, "DOWNLOAD_ERROR", "تعذر تنزيل الملف");
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (isDesktop()) return desktopFetch<T>(path, init);
  return serverFetch<T>(path, init);
}

export function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "حدث خطأ غير متوقع";
}