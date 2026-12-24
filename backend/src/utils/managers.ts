const TIMEOUT_MS = 20000;
const INVENTORY_LIST_TIMEOUT_MS = 4000;
const INVENTORY_ITEMS_TIMEOUT_MS = 4000;
const INVENTORY_CONCURRENCY = 8;
const INVENTORY_CACHE_TTL_MS = 90 * 1000;
const INVENTORY_STALE_TTL_MS = 15 * 60 * 1000;
const PROJECTS_TTL_MS = 5 * 60 * 1000;
const SECTORS_TTL_MS = 5 * 60 * 1000;

export class ManagersApiError extends Error {
  status: number;
  upstreamStatus?: number;

  constructor(message: string, status: number, upstreamStatus?: number) {
    super(message);
    this.name = "ManagersApiError";
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

export interface ManagersRoom {
  id: number;
  title: string;
}

export interface ManagersProject {
  id: number;
  title: string;
  code: string | null;
  roomId: number | null;
  roomTitle: string | null;
  status: string | null;
  /** القطاعات (الغرف) التي يسمح التوكن بالتقديم عليها ضمن هذا المشروع */
  rooms: ManagersRoom[];
}

/** قطاع طلبات احتياج مصرّح به للتوكن — من /requisitions/sectors (وليس غرف المشروع) */
export interface ManagersSector {
  id: number;
  name: string;
  code: string | null;
  description: string | null;
  sortOrder: number | null;
}

export interface ManagersRequisition {
  id: number;
  requisition_number: string;
  status: string;
  status_label?: string | null;
}

export interface ManagersRepairOrder {
  id: number;
  order_number: string;
  status: string;
}

export interface ManagersProjectMatch {
  project: ManagersProject | null;
  ambiguous: ManagersProject[];
}

type JsonRecord = Record<string, unknown>;

let projectsCache: { expiresAt: number; data: ManagersProject[] } | null = null;
let sectorsCache: { expiresAt: number; data: ManagersSector[] } | null = null;
let inventoryCache: {
  key: string;
  fetchedAt: string;
  expiresAt: number;
  staleUntil: number;
  storages: ManagersStorageInventory[];
  warnings: { code: string; message: string }[];
} | null = null;

/** يمسح كاش المشاريع والقطاعات — للاختبارات أو بعد تحديث الإعدادات */
export function clearManagersCache() {
  projectsCache = null;
  sectorsCache = null;
  inventoryCache = null;
}

function config() {
  const baseUrl = (process.env.MANAGERS_API_URL || "").trim().replace(/\/+$/, "");
  if (!baseUrl) {
    throw new ManagersApiError("لم يتم إعداد رابط نظام المدرين (MANAGERS_API_URL)", 501);
  }
  // المسارات بتتبنى بإلحاق /requisitions/... على الأساس — أساس غلط بيوصل كـ 404 من المدرين
  // ويُقرأ كأن النظام معطّل. نرفض هنا باسم المتغير، وبنطبع المسار بس من غير النطاق.
  if (!/\/api$/i.test(baseUrl)) {
    const pathOnly = baseUrl.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, "") || "/";
    throw new ManagersApiError(
      `إعداد MANAGERS_API_URL غلط: لازم يكون أساس الـ API وينتهي بـ /api، والمسار الحالي «${pathOnly}» بيرفضه نظام المدرين (404)`,
      501
    );
  }
  const token = (process.env.MANAGERS_API_TOKEN || "").trim();
  if (!token) {
    throw new ManagersApiError("لم يتم إعداد مفتاح نظام المدرين (MANAGERS_API_TOKEN)", 501);
  }
  return { baseUrl, token };
}

function errorText(body: unknown, fallback: string): string {
  if (typeof body === "string" && body.trim()) return body.trim().slice(0, 400);
  if (body && typeof body === "object") {
    const obj = body as JsonRecord;
    for (const key of ["message", "error", "errors", "detail"]) {
      const value = obj[key];
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 400);
      if (Array.isArray(value) && value.length) {
        return value.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join("؛ ").slice(0, 400);
      }
      if (value && typeof value === "object") {
        const parts = Object.values(value)
          .flat()
          .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
          .filter(Boolean);
        if (parts.length) return parts.join("؛ ").slice(0, 400);
      }
    }
  }
  return fallback;
}

async function request<T>(
  path: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const { baseUrl, token } = config();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${token}`,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? TIMEOUT_MS),
    });
  } catch (err) {
    const cause = (err as { cause?: { message?: string } }).cause?.message;
    const detail = err instanceof Error ? `${err.message}${cause ? ` (${cause})` : ""}` : String(err);
    throw new ManagersApiError(`تعذر الاتصال بنظام المدرين: ${detail}`, 502);
  }

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  if (!res.ok) {
    // 401 معناه التوكن نفسه مرفوض عند المدرين — خطأ إعدادات مش خطأ طلب، فالرسالة
    // بتسمّي المتغير اللي لازم يتحدّث من غير ما تطبع أي جزء من التوكن.
    if (res.status === 401) {
      throw new ManagersApiError(
        `توكن نظام المدرين مرفوض (HTTP 401): ${errorText(
          body,
          "رمز التوكن غير صحيح أو تم تعطيله أو انتهت صلاحيته"
        )} — يجب تحديث MANAGERS_API_TOKEN ثم إعادة تشغيل السيرفر`,
        502,
        res.status
      );
    }
    throw new ManagersApiError(
      `نظام المدرين رفض الطلب (HTTP ${res.status}): ${errorText(body, res.statusText || "خطأ غير معروف")}`,
      502,
      res.status
    );
  }

  if (body && typeof body === "object" && (body as JsonRecord).ok === false) {
    throw new ManagersApiError(
      `نظام المدرين رفض الطلب: ${errorText(body, "خطأ غير معروف")}`,
      502
    );
  }

  return body as T;
}

function toInt(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function toText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** رقم كمية: يقبل رقماً أو نصاً رقمياً، ويرفض الفراغ/NaN. المقادير الكسرية مسموحة (كميات مخزون). */
function toQuantity(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim().replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** معرّف مرجعي: نصي أو رقمي موجب — يُحوَّل لنص دائماً لثبات الـ DTO */
function toRefId(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return String(value);
  return null;
}

/**
 * استخراج مصفوفة من أي شكل ردّ معروف: مصفوفة مباشرة، أو {items|data|results|storages|projects}،
 * أو مغلف {ok:true,data:[...]} / {data:{items:[...]}} — مرونة مقصودة لأن عقد المخازن غير موثّق بعد.
 * يرجع null لو الشكل غير مفهوم (يُحوَّل لاحقاً لخطأ صريح لا لقائمة فارغة صامتة).
 */
function extractArray(body: unknown, keys: string[]): unknown[] | null {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return null;
  const obj = body as JsonRecord;
  for (const key of keys) {
    if (Array.isArray(obj[key])) return obj[key] as unknown[];
  }
  const data = obj.data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    const inner = data as JsonRecord;
    for (const key of keys) {
      if (Array.isArray(inner[key])) return inner[key] as unknown[];
    }
    if (Array.isArray(inner.items)) return inner.items as unknown[];
  }
  return null;
}

export interface ManagersStorageBalanceItem {
  itemId: string;
  itemName: string;
  unit: string | null;
  balance: number;
  consumed: number | null;
  remaining: number | null;
  storageId: string;
  storageName: string | null;
}

export interface ManagersStorageInventory {
  storageId: string;
  storageName: string | null;
  items: ManagersStorageBalanceItem[];
}

/** قراءة بند مخزن واحد من أي شكل ردّ: حقول بديلة (balance|quantity|initialBalance...) بلا افتراض شكل وحيد */
function readStorageMeta(raw: JsonRecord): { id: string; name: string | null } | null {
  const id =
    toRefId(raw.id) ?? toRefId(raw.storageId) ?? toRefId(raw.storage_id) ?? toRefId(raw.code);
  if (!id) return null;
  const name =
    toText(raw.name) ?? toText(raw.title) ?? toText(raw.storageName) ?? toText(raw.storage_name);
  return { id, name };
}

function readBalanceItem(raw: JsonRecord, storage: { id: string; name: string | null }): ManagersStorageBalanceItem | null {
  const itemId =
    toRefId(raw.itemId) ?? toRefId(raw.item_id) ?? toRefId(raw.id) ?? toRefId(raw.code);
  const itemName = toText(raw.itemName) ?? toText(raw.item_name) ?? toText(raw.name) ?? toText(raw.title);
  if (!itemId || !itemName) return null;
  const balance =
    toQuantity(raw.balance) ??
    toQuantity(raw.quantity) ??
    toQuantity(raw.initialBalance) ??
    toQuantity(raw.initial_balance) ??
    toQuantity(raw.stock) ??
    toQuantity(raw.onHand) ??
    toQuantity(raw.on_hand);
  if (balance === null) return null;
  const unit = toText(raw.unit) ?? toText(raw.unitName) ?? toText(raw.unit_name);
  const consumed =
    toQuantity(raw.consumed) ?? toQuantity(raw.consumption) ?? toQuantity(raw.used);
  const explicitRemaining =
    toQuantity(raw.remaining) ?? toQuantity(raw.remain) ?? toQuantity(raw.remainingBalance);
  const remaining = explicitRemaining ?? (consumed !== null ? balance - consumed : null);
  return {
    itemId,
    itemName,
    unit,
    balance,
    consumed,
    remaining,
    storageId: toRefId(raw.storageId) ?? toRefId(raw.storage_id) ?? storage.id,
    storageName:
      toText(raw.storageName) ?? toText(raw.storage_name) ?? storage.name,
  };
}

/**
 * جلب مخازن MMS وأرصدتها من الخادم (قراءة فقط).
 * المرونة في الأشكال مقصودة لأن عقد المخازن غير موثّق بعد إصلاح MMS —
 * لكن النموذج المُرجَع ثابت: {storageId, storageName, items:[...]} لكل مخزن.
 * فشل مخزن منفرد لا يُخفى: يُرمى كخطأ بعد جمع سياق المخازن إن فشل الكل،
 * أو يُسجَّل في warnings عند نجاح البعض (انظر المستدعي في وحدة inventory).
 */
export async function managersStorageInventory(): Promise<{
  storages: ManagersStorageInventory[];
  warnings: { code: string; message: string }[];
  fetchedAt: string;
}> {
  const { baseUrl, token } = config();
  const cacheKey = `${baseUrl}\n${token}`;
  const now = Date.now();
  if (inventoryCache && inventoryCache.key === cacheKey && inventoryCache.expiresAt > now) {
    return {
      storages: inventoryCache.storages,
      warnings: [...inventoryCache.warnings],
      fetchedAt: inventoryCache.fetchedAt,
    };
  }

  const staleFallback = () => {
    if (
      inventoryCache &&
      inventoryCache.key === cacheKey &&
      inventoryCache.staleUntil > Date.now()
    ) {
      return {
        storages: inventoryCache.storages,
        warnings: [
          ...inventoryCache.warnings,
          {
            code: "INVENTORY_STALE_CACHE",
            message:
              "تعذّر تحديث مخزون نظام المدرين؛ تُعرض آخر نسخة ناجحة مخزّنة مؤقتاً (وقت الجلب الأصلي في fetchedAt).",
          },
        ],
        fetchedAt: inventoryCache.fetchedAt,
      };
    }
    return null;
  };

  const warnings: { code: string; message: string }[] = [];
  let storagesBody: unknown;
  try {
    storagesBody = await request<unknown>("/storages", {
      timeoutMs: INVENTORY_LIST_TIMEOUT_MS,
    });
  } catch (err) {
    const fallback = staleFallback();
    if (fallback) return fallback;
    throw err;
  }
  const rawStorages = extractArray(storagesBody, ["storages", "items", "results", "data"]);
  if (rawStorages === null) {
    const fallback = staleFallback();
    if (fallback) return fallback;
    throw new ManagersApiError(
      "ردّ نظام المدرين لقائمة المخازن غير متوافق مع المتوقع",
      502
    );
  }

  const metas: { id: string; name: string | null }[] = [];
  for (const entry of rawStorages) {
    if (!entry || typeof entry !== "object") continue;
    const meta = readStorageMeta(entry as JsonRecord);
    if (meta && !metas.some((m) => m.id === meta.id)) metas.push(meta);
  }
  if (!metas.length) {
    // قائمة فارغة صريحة من MMS (لا مخازن) — ليست خطأ، وستعرض الواجهة حالة فارغة واضحة
    return { storages: [], warnings, fetchedAt: new Date().toISOString() };
  }

  // نداء /items لكل مخزن بالتوازي مع حد تزامن — كان التنفيذ التسلسلي يستهلك
  // مهلة الخادم كاملة (20ث × عدد المخازن) فيرجع 504 رغم أن MMS يعمل.
  const results: (ManagersStorageInventory | null)[] = new Array(metas.length).fill(null);
  let failed = 0;
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const index = nextIndex++;
      if (index >= metas.length) return;
      const meta = metas[index];
      try {
        // عقد MMS الحالي: /balance يطلب صنفاً محدداً (يرفض بـ400 بدونه)،
        // فأصناف المخزن ومعها الرصيد تُقرأ من /items (نداء واحد لكل مخزن).
        const itemsBody = await request<unknown>(
          `/storages/${encodeURIComponent(meta.id)}/items`,
          { timeoutMs: INVENTORY_ITEMS_TIMEOUT_MS }
        );
        const rawItems = extractArray(itemsBody, ["items", "balances", "results", "data"]);
        if (rawItems === null) {
          failed++;
          warnings.push({
            code: "INVENTORY_PARTIAL_FAILURE",
            message: `ردّ رصيد المخزن «${meta.name ?? meta.id}» غير متوافق مع المتوقع`,
          });
          continue;
        }
        const items: ManagersStorageBalanceItem[] = [];
        for (const entry of rawItems) {
          if (!entry || typeof entry !== "object") continue;
          const item = readBalanceItem(entry as JsonRecord, meta);
          if (item) items.push(item);
        }
        results[index] = { storageId: meta.id, storageName: meta.name, items };
      } catch (err) {
        failed++;
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push({
          code: "INVENTORY_PARTIAL_FAILURE",
          message: `تعذّر تحميل رصيد المخزن «${meta.name ?? meta.id}» (${msg.slice(0, 200)})`,
        });
      }
    }
  }

  const workerCount = Math.min(INVENTORY_CONCURRENCY, metas.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const loaded = results.filter((r): r is ManagersStorageInventory => r !== null);
  const fetchedAt = new Date().toISOString();
  if (!loaded.length && failed > 0) {
    const fallback = staleFallback();
    if (fallback) return fallback;
    throw new ManagersApiError(
      `تعذّر تحميل أرصدة كل مخازن نظام المدرين${warnings.length ? `: ${warnings[0].message}` : ""}`,
      502
    );
  }

  if (failed === 0) {
    inventoryCache = {
      key: cacheKey,
      fetchedAt,
      expiresAt: now + INVENTORY_CACHE_TTL_MS,
      staleUntil: now + INVENTORY_STALE_TTL_MS,
      storages: loaded,
      warnings: [...warnings],
    };
  }
  return { storages: loaded, warnings, fetchedAt };
}

/**
 * البحث عن رصيد صنف في مخزن (قراءة فقط) — مرآة خادمية لـ searchItemBalance القديمة في الواجهة.
 * يرجع null لو تعذّر أو لم يُوجد الصنف (الفرق موثّق في رسالة الـ warning عند الحاجة).
 */
export async function managersSearchItemBalance(
  itemId: string,
  storageId?: string
): Promise<ManagersStorageBalanceItem | null> {
  const qs = new URLSearchParams({ itemId });
  if (storageId) qs.set("storageId", storageId);
  let body: unknown;
  try {
    body = await request<unknown>(`/storages/search-item?${qs.toString()}`);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object") return null;
  const obj = body as JsonRecord;
  const candidate = (obj.item && typeof obj.item === "object" ? (obj.item as JsonRecord) : obj) as JsonRecord;
  const storage = {
    id: toRefId(candidate.storageId) ?? toRefId(candidate.storage_id) ?? storageId ?? "",
    name: toText(candidate.storageName) ?? toText(candidate.storage_name),
  };
  return readBalanceItem(candidate, storage);
}

function readProject(raw: JsonRecord): ManagersProject | null {
  const id = toInt(raw.id);
  const title = toText(raw.title);
  if (!id || !title) return null;
  const rawRooms = Array.isArray(raw.rooms) ? raw.rooms : [];
  const rooms: ManagersRoom[] = [];
  for (const item of rawRooms) {
    if (!item || typeof item !== "object") continue;
    const record = item as JsonRecord;
    const roomId = toInt(record.room_id);
    const roomTitle = toText(record.room_title);
    if (!roomId || !roomTitle) continue;
    if (rooms.some((r) => r.id === roomId)) continue;
    rooms.push({ id: roomId, title: roomTitle });
  }
  // المشروع بلا مصفوفة rooms لكن له غرفة ضمنية واحدة — نعتبرها القائمة المتاحة
  if (!rooms.length) {
    const roomId = toInt(raw.room_id);
    const roomTitle = toText(raw.room_title);
    if (roomId && roomTitle) rooms.push({ id: roomId, title: roomTitle });
  }
  return {
    id,
    title,
    code: toText(raw.code),
    roomId: toInt(raw.room_id),
    roomTitle: toText(raw.room_title),
    status: toText(raw.status),
    rooms,
  };
}

export async function managersProjects(force = false): Promise<ManagersProject[]> {
  if (!force && projectsCache && projectsCache.expiresAt > Date.now()) {
    return projectsCache.data;
  }

  const body = await request<JsonRecord>("/requisitions/projects");
  const rawProjects = Array.isArray(body.projects) ? body.projects : [];
  const projects = rawProjects
    .map((item) => (item && typeof item === "object" ? readProject(item as JsonRecord) : null))
    .filter((item): item is ManagersProject => item !== null);

  if (!projects.length) {
    throw new ManagersApiError("لم يرجع نظام المدرين أي مشاريع متاحة", 502);
  }

  projectsCache = { expiresAt: Date.now() + PROJECTS_TTL_MS, data: projects };
  return projects;
}

function readSector(raw: JsonRecord): ManagersSector | null {
  const id = toInt(raw.id);
  const name = toText(raw.name) ?? toText(raw.title);
  if (!id || !name) return null;
  return {
    id,
    name,
    code: toText(raw.code),
    description: toText(raw.description),
    sortOrder: toInt(raw.sort_order),
  };
}

/**
 * قطاعات طلبات الاحتياج المصرّح بها للتوكن من /requisitions/sectors.
 * دي المصدر الصحيح لمعرّف القطاع اللي بيتبعت كـ room_id — مش غرف المشروع.
 */
export async function managersSectors(force = false): Promise<ManagersSector[]> {
  if (!force && sectorsCache && sectorsCache.expiresAt > Date.now()) {
    return sectorsCache.data;
  }

  const body = await request<JsonRecord>("/requisitions/sectors");
  const rawSectors = Array.isArray(body.sectors)
    ? body.sectors
    : body.data && Array.isArray((body.data as JsonRecord).sectors)
      ? ((body.data as JsonRecord).sectors as unknown[])
      : Array.isArray(body.data)
        ? (body.data as unknown[])
        : [];

  const sectors = rawSectors
    .map((item) => (item && typeof item === "object" ? readSector(item as JsonRecord) : null))
    .filter((item): item is ManagersSector => item !== null);

  const unique = new Map<number, ManagersSector>();
  for (const sector of sectors) if (!unique.has(sector.id)) unique.set(sector.id, sector);
  sectorsCache = { expiresAt: Date.now() + SECTORS_TTL_MS, data: [...unique.values()] };
  return sectorsCache.data;
}

const DIACRITICS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g;
const NON_WORD = /[^\p{L}\p{N}]+/gu;

export function normalizeArabic(value: string): string {
  return value
    .normalize("NFKD")
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(NON_WORD, " ")
    .trim()
    .toLowerCase();
}

function compact(value: string): string {
  return normalizeArabic(value).replace(/\s+/g, "");
}

const PROJECT_ALIASES: Record<string, string> = {
  ابوقيركباري: "ابوقير",
  ابوقيرطرق: "ابوقير",
  ابوقيركباريc: "ابوقير",
  كوبريالحمام: "ترعهالحمام",
};

function hasRoom(project: ManagersProject) {
  return project.roomId !== null;
}

function preferProject(projects: ManagersProject[]): ManagersProject {
  return [...projects].sort((a, b) => {
    if (hasRoom(a) !== hasRoom(b)) return hasRoom(a) ? -1 : 1;
    if ((a.status === "active") !== (b.status === "active")) return a.status === "active" ? -1 : 1;
    return a.id - b.id;
  })[0];
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = new Uint32Array(b.length + 1);
  let next = new Uint32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    next[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      next[j] = Math.min(next[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, next] = [next, prev];
  }

  return prev[b.length];
}

function nameScore(localName: string, remoteName: string): number {
  const localNorm = normalizeArabic(localName);
  const remoteNorm = normalizeArabic(remoteName);
  const localCompact = localNorm.replace(/\s+/g, "");
  const remoteCompact = remoteNorm.replace(/\s+/g, "");

  if (!localCompact || !remoteCompact) return 0;
  if (localCompact === remoteCompact) return 1;

  const maxLen = Math.max(localCompact.length, remoteCompact.length);
  let score = 1 - levenshtein(localCompact, remoteCompact) / maxLen;

  const localTokens = localNorm.split(" ").filter(Boolean);
  const remoteTokens = remoteNorm.split(" ").filter(Boolean);
  const isSubset = (small: string[], big: string[]) =>
    small.length > 0 && small.length <= big.length && small.every((token) => big.includes(token));

  if (isSubset(remoteTokens, localTokens) || isSubset(localTokens, remoteTokens)) {
    const extraTokens = Math.abs(localTokens.length - remoteTokens.length);
    score = Math.max(score, 0.9 - extraTokens * 0.02);
  }

  return score;
}

const MIN_MATCH_SCORE = 0.84;

export async function matchManagersProject(project: {
  name: string;
  code?: string | null;
}): Promise<ManagersProjectMatch> {
  const projects = await managersProjects();

  if (project.code) {
    const code = project.code.trim().toLowerCase();
    const byCode = projects.filter((p) => p.code && p.code.toLowerCase() === code);
    if (byCode.length) return { project: preferProject(byCode), ambiguous: [] };
  }

  const localCompact = compact(project.name);
  if (!localCompact) return { project: null, ambiguous: [] };

  const aliasTarget = PROJECT_ALIASES[localCompact];
  if (aliasTarget) {
    const aliasMatches = projects.filter((p) => compact(p.title) === aliasTarget);
    if (aliasMatches.length) return { project: preferProject(aliasMatches), ambiguous: [] };
  }

  const exactMatches = projects.filter((p) => compact(p.title) === localCompact);
  if (exactMatches.length) return { project: preferProject(exactMatches), ambiguous: [] };

  const scored = projects
    .map((p) => ({ project: p, score: nameScore(project.name, p.title) }))
    .filter((item) => item.score >= MIN_MATCH_SCORE)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (hasRoom(a.project) !== hasRoom(b.project)) return hasRoom(a.project) ? -1 : 1;
      return a.project.id - b.project.id;
    });

  if (!scored.length) return { project: null, ambiguous: [] };

  const best = scored[0];
  const rival = scored[1];
  if (rival && best.score - rival.score < 0.02 && hasRoom(best.project) === hasRoom(rival.project)) {
    return { project: null, ambiguous: [best.project, rival.project] };
  }

  return { project: best.project, ambiguous: [] };
}

export async function resolveManagersProject(project: {
  name: string;
  code?: string | null;
}): Promise<ManagersProject> {
  const { project: matched, ambiguous } = await matchManagersProject(project);

  if (matched) return matched;

  const projects = await managersProjects();
  const available = [...new Set(projects.map((p) => p.title))].join("، ");

  if (ambiguous.length) {
    throw new ManagersApiError(
      `اسم المشروع «${project.name}» يطابق أكثر من مشروع في نظام المدرين: ${ambiguous
        .map((p) => p.title)
        .join("، ")}. راجع اسم المشروع أو اختر مشروعًا مختلفًا`,
      422
    );
  }

  throw new ManagersApiError(
    `تعذر مطابقة مشروع «${project.name}» بأي مشروع في نظام المدرين. المشاريع المتاحة: ${available}`,
    422
  );
}

function parseCreatedId(body: JsonRecord): number | null {
  const data = body.data && typeof body.data === "object" ? (body.data as JsonRecord) : null;
  const entity =
    body.requisition && typeof body.requisition === "object"
      ? (body.requisition as JsonRecord)
      : body.repair_order && typeof body.repair_order === "object"
        ? (body.repair_order as JsonRecord)
        : null;
  return (
    toInt(body.id) ??
    toInt(data?.id) ??
    toInt(entity?.id) ??
    null
  );
}

function parseCreatedNumber(body: JsonRecord, keys: string[]): string | null {
  const data = body.data && typeof body.data === "object" ? (body.data as JsonRecord) : null;
  const entity =
    body.requisition && typeof body.requisition === "object"
      ? (body.requisition as JsonRecord)
      : body.repair_order && typeof body.repair_order === "object"
        ? (body.repair_order as JsonRecord)
        : null;

  for (const source of [body, data, entity]) {
    if (!source) continue;
    for (const key of keys) {
      const value = toText(source[key]);
      if (value) return value;
    }
  }
  return null;
}

export async function createRequisition(payload: JsonRecord): Promise<{ id: number; number: string | null }> {
  const body = await request<JsonRecord>("/requisitions", { method: "POST", body: payload });
  const id = parseCreatedId(body);
  if (!id) throw new ManagersApiError("تم إرسال الطلب لكن استجابة نظام المدرين لا تحتوي على رقم تعريفي", 502);
  return { id, number: parseCreatedNumber(body, ["requisition_number", "number"]) };
}

export async function getRequisition(id: number): Promise<ManagersRequisition> {
  const body = await request<JsonRecord>(`/requisitions/${id}`);
  const raw = body.requisition;
  if (!raw || typeof raw !== "object") {
    throw new ManagersApiError("استجابة نظام المدرين لطلب الاحتياج غير صحيحة", 502);
  }
  const record = raw as JsonRecord;
  return {
    id: toInt(record.id) ?? id,
    requisition_number: toText(record.requisition_number) ?? "",
    status: toText(record.status) ?? "",
    status_label: toText(record.status_label),
  };
}

export async function updateRequisition(id: number, payload: JsonRecord): Promise<void> {
  await request<JsonRecord>(`/requisitions/${id}`, { method: "PUT", body: payload });
}

export async function deleteRequisition(id: number): Promise<"deleted" | "missing"> {
  try {
    await request<JsonRecord>(`/requisitions/${id}`, { method: "DELETE" });
    return "deleted";
  } catch (err) {
    if (err instanceof ManagersApiError && err.upstreamStatus === 404) return "missing";
    throw err;
  }
}

export async function createRepairOrder(payload: JsonRecord): Promise<{ id: number; number: string | null }> {
  const body = await request<JsonRecord>("/repair-orders", { method: "POST", body: payload });
  const id = parseCreatedId(body);
  if (!id) throw new ManagersApiError("تم إرسال الطلب لكن استجابة نظام المدرين لا تحتوي على رقم تعريفي", 502);
  return { id, number: parseCreatedNumber(body, ["order_number", "number"]) };
}

export async function getRepairOrder(id: number): Promise<ManagersRepairOrder> {
  const body = await request<JsonRecord>(`/repair-orders/${id}`);
  const raw = body.repair_order;
  if (!raw || typeof raw !== "object") {
    throw new ManagersApiError("استجابة نظام المدرين لأمر الإصلاح غير صحيحة", 502);
  }
  const record = raw as JsonRecord;
  return {
    id: toInt(record.id) ?? id,
    order_number: toText(record.order_number) ?? "",
    status: toText(record.status) ?? "",
  };
}

export async function updateRepairOrder(id: number, payload: JsonRecord): Promise<void> {
  await request<JsonRecord>(`/repair-orders/${id}`, { method: "PUT", body: payload });
}

export async function deleteRepairOrder(id: number): Promise<"deleted" | "missing"> {
  try {
    await request<JsonRecord>(`/repair-orders/${id}`, { method: "DELETE" });
    return "deleted";
  } catch (err) {
    if (err instanceof ManagersApiError && err.upstreamStatus === 404) return "missing";
    throw err;
  }
}

export const requisitionStatusLabels: Record<string, string> = {
  review_in_progress: "قيد المراجعة",
  reviewed: "تمت المراجعة",
  warehouse_in_progress: "قيد التنفيذ بالمخازن",
  warehouse_completed: "تم التوريد من المخازن",
  purchasing_in_progress: "قيد الشراء",
  purchasing_completed: "تم الشراء",
  cancelled: "ملغي",
  postponed: "مؤجل",
};

export const repairOrderStatusLabels: Record<string, string> = {
  in_repair: "قيد الإصلاح",
  repaired_disbursed: "تم الإصلاح والصرف",
  cancelled: "ملغي",
};

export function requisitionStatusLabel(status: string | null | undefined): string | null {
  if (!status) return null;
  return requisitionStatusLabels[status] ?? status;
}

export function repairOrderStatusLabel(status: string | null | undefined): string | null {
  if (!status) return null;
  return repairOrderStatusLabels[status] ?? status;
}

export function mapRequisitionDepartment(value: string): "مخازن" | "مشتريات" | "متابعة" {
  const normalized = normalizeArabic(value);
  if (normalized.includes("مشتريات")) return "مشتريات";
  if (normalized.includes("متابعه")) return "متابعة";
  return "مخازن";
}

export function managersDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

/** القطاع المحلي بالقدر اللازم للربط — بلا ارتباط مباشر بنموذج Prisma */
export interface LocalSectorForManagers {
  id: number;
  name: string;
  managersRoomId: number | null;
  managersRoomTitle?: string | null;
}

// فحص محلي تمامًا: يمنع الإرسال المعروفة نتيجته (HTTP 403 «بدون قطاع») قبل ما يلمس الشبكة
export function assertSectorSendable(
  sector: LocalSectorForManagers | null | undefined
): LocalSectorForManagers {
  if (!sector) {
    throw new ManagersApiError(
      "اختر القطاع التابع للمشروع أولًا — نظام المدرين برفض طلبات الاحتياج بلا قطاع",
      422
    );
  }
  if (sector.managersRoomId == null) {
    throw new ManagersApiError(
      `القطاع «${sector.name}» غير مربوط بقطاع في نظام المدرين. من إدارة المشاريع → قطاعات هذا المشروع اختر «قطاع نظام المدرين» المطابق`,
      422
    );
  }
  return sector;
}

// معرّف القطاع الخارجي جايب من الربط المراجع، مش من معرّف EFMS ولا من تشابه الأسماء
export function resolveAuthorizedRoom(
  project: ManagersProject,
  sector: LocalSectorForManagers
): ManagersRoom {
  assertSectorSendable(sector);
  const roomId = sector.managersRoomId as number;
  const room = project.rooms.find((item) => item.id === roomId);
  if (!room) {
    const available = project.rooms.map((item) => `«${item.title}» (${item.id})`).join("، ") || "لا توجد قطاعات مصرّح بها لهذا المشروع";
    throw new ManagersApiError(
      `القطاع «${sector.managersRoomTitle ?? sector.name}» (معرّف ${roomId}) مش ضمن القطاعات المصرّح بها للتوكن في مشروع «${project.title}» عند المدرين. المتاحة: ${available}`,
      422
    );
  }
  return room;
}

/**
 * يتحقق من ربط القطاع المحلي مقابل قطاعات طلبات الاحتياج المصرّح بها للتوكن
 * (/requisitions/sectors) ويرجّع المعرّف اللي يتبعت كـ room_id.
 * لو تعذّر جلب القائمة (شبكة/إعدادات) بنكمل بالمعرّف المخزّن — سلوك الإرسال القديم.
 */
export async function resolveSendSector(
  sector: LocalSectorForManagers
): Promise<ManagersRoom> {
  assertSectorSendable(sector);
  const roomId = sector.managersRoomId as number;
  let sectors: ManagersSector[] = [];
  try {
    sectors = await managersSectors();
  } catch {
    return { id: roomId, title: sector.managersRoomTitle ?? sector.name };
  }
  if (!sectors.length) {
    return { id: roomId, title: sector.managersRoomTitle ?? sector.name };
  }
  const hit = sectors.find((item) => item.id === roomId);
  if (!hit) {
    const available = sectors.map((item) => `«${item.name}» (${item.id})`).join("، ");
    throw new ManagersApiError(
      `القطاع «${sector.managersRoomTitle ?? sector.name}» (معرّف ${roomId}) مش ضمن القطاعات المصرّح بها للتوكن في نظام المدرين. المتاحة: ${available}`,
      422
    );
  }
  return { id: hit.id, title: hit.name };
}
