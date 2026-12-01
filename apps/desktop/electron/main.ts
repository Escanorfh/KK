import { app, BrowserWindow, ipcMain, net } from "electron";
import * as path from "node:path";
import * as fs from "node:fs";
import crypto from "node:crypto";
import { openDatabase, getMeta, setMeta, getSyncMeta, type SqliteDb } from "./db/index";
import { createLocalPermit, updateLocalPermit, deleteLocalPermit, listLocalPermits, getLocalPermit } from "./db/local-permits";
import { listOutboxOperations, getOutboxCounts } from "./db/outbox";
import { listConflicts, resolveConflictKeepServer, resolveConflictApplyLocal } from "./db/sync-apply";
import { buildLocalPreview, commitLocalImport, generateTemplateWorkbook, buildLocalExport, listLocalImportHistory } from "./db/local-excel";
import { getLocalPermitReports } from "./db/local-reports";
import { SyncEngine, type SyncAuth } from "./sync/engine";
import { saveToken, loadToken, clearToken } from "./secure-store";

app.setName("SARF");

let db: SqliteDb | null = null;
let syncEngine: SyncEngine | null = null;
let mainWindow: BrowserWindow | null = null;

/**
 * Defensive one-time copy for offline data created by an older development profile
 * whose userData folder was named after the legacy product name. The packaged app
 * keeps the package-name-derived userData path, so this is normally a no-op; it only
 * runs when a legacy directory exists and the current database does not. Never
 * overwrite data that already exists in the current location.
 */
function migrateLegacyUserData(): void {
  const currentRoot = app.getPath("userData");
  const legacyRoot = path.join(app.getPath("appData"), "Disbursement Desktop");
  if (path.resolve(legacyRoot) === path.resolve(currentRoot)) return;

  const marker = path.join(currentRoot, "data", "legacy-userdata-migrated");
  if (fs.existsSync(marker)) return;

  const legacyDb = path.join(legacyRoot, "data", "disbursement.sqlite");
  const currentDb = path.join(currentRoot, "data", "disbursement.sqlite");
  if (!fs.existsSync(legacyDb) || fs.existsSync(currentDb)) return;

  fs.mkdirSync(path.dirname(currentDb), { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const source = legacyDb + suffix;
    if (fs.existsSync(source)) fs.copyFileSync(source, currentDb + suffix);
  }

  const legacySession = path.join(legacyRoot, "secure", "session.bin");
  if (fs.existsSync(legacySession)) {
    fs.mkdirSync(path.join(currentRoot, "secure"), { recursive: true });
    fs.copyFileSync(legacySession, path.join(currentRoot, "secure", "session.bin"));
  }

  fs.writeFileSync(marker, new Date().toISOString());
}

function getDb(): SqliteDb {
  if (!db) throw new Error("DB_NOT_INITIALIZED");
  return db;
}

function getApiBase(): string {
  return process.env.DESKTOP_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
}

function getCurrentUserId(): string | null {
  return getMeta(getDb(), "current_user_id");
}

function getDeviceUuid(): string {
  const d = getDb();
  let id = getMeta(d, "device_uuid");
  if (!id) {
    id = crypto.randomUUID();
    setMeta(d, "device_uuid", id);
  }
  return id;
}

async function getAuth(): Promise<SyncAuth | null> {
  const token = loadToken();
  const userId = getCurrentUserId();
  const deviceUuid = getDeviceUuid();
  if (!token || !userId) return null;
  return { token, userId, deviceUuid };
}

function ensureUserScope(userId: unknown): string {
  const current = getCurrentUserId();
  if (typeof userId === "string" && userId) {
    if (current && current !== userId) throw new Error("ACCOUNT_MISMATCH");
    return userId;
  }
  if (!current) throw new Error("NO_SESSION");
  return current;
}

function validateId(id: unknown): string {
  if (typeof id !== "string" || !/^[0-9a-fA-F-]{36}$/.test(id)) throw new Error("INVALID_ID");
  return id;
}

function hasXlsxSignature(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05) && (buffer[3] === 0x04 || buffer[3] === 0x06);
}

function validatePermitInput(input: any) {
  if (!input || typeof input !== "object") throw new Error("INVALID_INPUT");
  const permitNumber = String(input.permitNumber ?? "").trim();
  const permitDate = String(input.permitDate ?? "").trim();
  const projectId = String(input.projectId ?? "").trim();
  const requestingEntityId = String(input.requestingEntityId ?? "").trim();
  if (!permitNumber || !permitDate || !projectId || !requestingEntityId) throw new Error("INVALID_INPUT");
  if (!Array.isArray(input.items) || input.items.length < 1) throw new Error("INVALID_INPUT");
  const items = input.items.map((it: any) => ({
    id: typeof it?.id === "string" ? it.id : undefined,
    itemName: String(it?.itemName ?? "").trim(),
    quantity: it?.quantity === null || it?.quantity === undefined ? null : Number(it.quantity),
    unitId: it?.unitId ?? null,
    unitText: it?.unitText ?? null,
    notes: it?.notes ?? null,
  }));
  if (items.some((it: any) => !it.itemName)) throw new Error("INVALID_INPUT");
  return {
    permitNumber,
    permitDate,
    projectId,
    sectorId: input.sectorId ?? null,
    requestingEntityId,
    notes: input.notes ?? null,
    items,
  };
}

function getAllowedAppOrigins(): Set<string> {
  const origins = new Set<string>();
  const raw = process.env.DESKTOP_WEB_URL ?? "http://localhost:3000";
  try { origins.add(new URL(raw).origin); } catch {}
  // Allow localhost dev origins explicitly.
  origins.add("http://localhost:3000");
  origins.add("http://localhost:5173");
  origins.add("http://127.0.0.1:3000");
  origins.add("http://127.0.0.1:5173");
  try {
    const configured = new URL(raw);
    if (configured.hostname === "localhost" || configured.hostname === "127.0.0.1") {
      origins.add(`${configured.protocol}//${configured.hostname}:${configured.port || (configured.protocol === "https:" ? "443" : "80")}`);
    }
  } catch {}
  return origins;
}

function isAllowedAppNavigation(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const allowed = getAllowedAppOrigins();
    if (allowed.has(parsed.origin)) return true;
    // Allow localhost/127.0.0.1 dev on any port to support local dev workflows.
    if ((parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function hardenWindow(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedAppNavigation(url)) {
      event.preventDefault();
    }
  });
  win.webContents.on("will-redirect", (event, url) => {
    if (!isAllowedAppNavigation(url)) {
      event.preventDefault();
    }
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  hardenWindow(win);

  const devUrl = process.env.DESKTOP_WEB_URL ?? "http://localhost:3000";
  win.loadURL(devUrl).catch((err) => {
    console.error("Failed to load desktop URL", err);
  });
}

function setupIpc() {
  ipcMain.handle("desktop:info", async () => {
    return {
      version: app.getVersion(),
      platform: process.platform,
      deviceUuid: getDeviceUuid(),
      apiBase: getApiBase(),
      online: net.isOnline(),
    };
  });

  ipcMain.handle("desktop:auth:setSession", async (_e, payload: any) => {
    if (!payload || typeof payload !== "object") throw new Error("INVALID_INPUT");
    const token = typeof payload.token === "string" ? payload.token : null;
    const user = payload.user;
    if (!user?.id) throw new Error("INVALID_INPUT");
    const current = getCurrentUserId();
    if (current && current !== user.id) {
      // Account switch: keep local data but require explicit awareness. We scope by userId so no mixing.
      // Clear active token/session meta for previous user context; do not delete outbox.
      setMeta(getDb(), "last_account_switch_at", new Date().toISOString());
      setMeta(getDb(), "previous_user_id", current);
    }
    if (token) saveToken(token);
    setMeta(getDb(), "current_user_id", String(user.id));
    setMeta(getDb(), "current_user_json", JSON.stringify({
      id: user.id, username: user.username, displayName: user.displayName, role: user.role, status: user.status,
    }));
    if (payload.device?.deviceUuid) {
      setMeta(getDb(), "device_uuid", String(payload.device.deviceUuid));
      setMeta(getDb(), "device_db_id", String(payload.device.id ?? ""));
    }
    // upsert cached user
    getDb().prepare(
      `INSERT INTO cached_users (id, username, display_name, role, status, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET username=excluded.username, display_name=excluded.display_name, role=excluded.role, status=excluded.status, updated_at=datetime('now')`,
    ).run(user.id, user.username ?? "", user.displayName ?? "", user.role ?? "", user.status ?? "active");

    // kick sync
    void syncEngine?.syncNow("login");
    return { ok: true };
  });

  ipcMain.handle("desktop:auth:clearSession", async () => {
    clearToken();
    // Keep outbox and local data, but clear all local session scope to prevent cross-account leakage.
    const d = getDb();
    for (const key of [
      "current_user_id",
      "current_user_json",
      "device_db_id",
      "auth_cleared",
      "current_session_cleared_at",
      "last_account_switch_at",
      "previous_user_id",
    ]) {
      d.prepare("DELETE FROM local_meta WHERE key = ?").run(key);
    }
    setMeta(d, "current_session_cleared_at", new Date().toISOString());
    return { ok: true };
  });

  ipcMain.handle("desktop:auth:getSession", async () => {
    const userJson = getMeta(getDb(), "current_user_json");
    const user = userJson ? JSON.parse(userJson) : null;
    const token = loadToken();
    return {
      user,
      hasToken: Boolean(token),
      deviceUuid: getDeviceUuid(),
      currentUserId: getCurrentUserId(),
    };
  });

  ipcMain.handle("desktop:permits:list", async (_e, filters: any) => {
    const userId = getCurrentUserId();
    if (!userId) return { data: [], total: 0 };
    return listLocalPermits(getDb(), userId, filters && typeof filters === "object" ? filters : {});
  });

  ipcMain.handle("desktop:permits:get", async (_e, id: unknown) => {
    const userId = getCurrentUserId();
    if (!userId) return null;
    return getLocalPermit(getDb(), validateId(id), userId);
  });

  ipcMain.handle("desktop:permits:create", async (_e, input: unknown) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const deviceUuid = getDeviceUuid();
    const deviceDbId = getMeta(getDb(), "device_db_id");
    const data = validatePermitInput(input);
    const result = createLocalPermit(getDb(), { userId, deviceUuid, deviceDbId, input: data });
    void syncEngine?.syncNow("local-write");
    return result;
  });

  ipcMain.handle("desktop:permits:update", async (_e, payload: any) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const id = validateId(payload?.id);
    const data = validatePermitInput(payload?.input);
    const baseServerVersion = payload?.input?.version ?? payload?.input?.baseServerVersion ?? null;
    const deviceUuid = getDeviceUuid();
    const deviceDbId = getMeta(getDb(), "device_db_id");
    const result = updateLocalPermit(getDb(), { id, userId, deviceUuid, deviceDbId, input: data, baseServerVersion });
    void syncEngine?.syncNow("local-write");
    return result;
  });

  ipcMain.handle("desktop:permits:delete", async (_e, payload: any) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const id = validateId(payload?.id);
    const baseServerVersion = payload?.baseServerVersion ?? null;
    const deviceUuid = getDeviceUuid();
    const deviceDbId = getMeta(getDb(), "device_db_id");
    const result = deleteLocalPermit(getDb(), { id, userId, deviceUuid, deviceDbId, baseServerVersion });
    void syncEngine?.syncNow("local-write");
    return result;
  });

  ipcMain.handle("desktop:refdata:list", async (_e, kind: unknown) => {
    const allowed = ["projects", "sectors", "requesting_entities", "units"] as const;
    if (typeof kind !== "string" || !allowed.includes(kind as any)) throw new Error("INVALID_KIND");
    const table = kind === "projects" ? "cached_projects"
      : kind === "sectors" ? "cached_sectors"
      : kind === "requesting_entities" ? "cached_requesting_entities"
      : "cached_units";
    const rows = getDb().prepare(`SELECT id, name, is_active, deleted_at, sync_seq, updated_at FROM ${table} ORDER BY name ASC`).all();
    return { data: rows };
  });

  ipcMain.handle("desktop:sync:now", async () => {
    const status = await syncEngine?.syncNow("manual");
    return status ?? { running: false };
  });

  ipcMain.handle("desktop:sync:status", async () => {
    const base = syncEngine?.getStatus() ?? { running: false, lastSuccessAt: null, lastError: null, lastRunAt: null, pendingCount: 0, conflictCount: 0, failedCount: 0, syncedCount: 0 };
    return { ...base, online: net.isOnline(), deviceUuid: getDeviceUuid(), currentUserId: getCurrentUserId() };
  });

  ipcMain.handle("desktop:outbox:list", async (_e, limit: unknown) => {
    const userId = getCurrentUserId();
    if (!userId) return { data: [] };
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return { data: listOutboxOperations(getDb(), userId, lim) };
  });

  ipcMain.handle("desktop:conflicts:list", async () => {
    const userId = getCurrentUserId();
    if (!userId) return { data: [] };
    return { data: listConflicts(getDb(), userId) };
  });

  ipcMain.handle("desktop:conflicts:resolveKeepServer", async (_e, conflictId: unknown) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    resolveConflictKeepServer(getDb(), { conflictId: validateId(conflictId), userId });
    void syncEngine?.syncNow("conflict-resolved");
    return { ok: true };
  });

  ipcMain.handle("desktop:conflicts:resolveApplyLocal", async (_e, conflictId: unknown) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const deviceUuid = getDeviceUuid();
    const deviceDbId = getMeta(getDb(), "device_db_id");
    resolveConflictApplyLocal(getDb(), { conflictId: validateId(conflictId), userId, deviceUuid, deviceDbId });
    void syncEngine?.syncNow("conflict-resolved");
    return { ok: true };
  });

  ipcMain.handle("desktop:excel:template", async () => {
    const buf = await generateTemplateWorkbook();
    return { base64: buf.toString("base64"), fileName: "قالب_استيراد_أذونات_الصرف_v1.xlsx" };
  });

  ipcMain.handle("desktop:excel:preview", async (_e, payload: any) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const fileName = String(payload?.fileName ?? "import.xlsx");
    const operationId = typeof payload?.operationId === "string" && payload.operationId ? payload.operationId : crypto.randomUUID();
    const b64 = String(payload?.fileBase64 ?? "");
    if (!b64) throw new Error("FILE_REQUIRED");
    const buffer = Buffer.from(b64, "base64");
    if (buffer.length > 5 * 1024 * 1024) throw new Error("FILE_TOO_LARGE");
    if (!hasXlsxSignature(buffer)) throw new Error("INVALID_EXCEL");
    const preview = await buildLocalPreview(getDb(), buffer, fileName, operationId);
    return { data: preview };
  });

  ipcMain.handle("desktop:excel:commit", async (_e, payload: any) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const fileName = String(payload?.fileName ?? "import.xlsx");
    const operationId = String(payload?.operationId ?? "");
    const mode = String(payload?.mode ?? "");
    const b64 = String(payload?.fileBase64 ?? "");
    if (!/^[0-9a-fA-F-]{36}$/.test(operationId)) throw new Error("INVALID_ID");
    if (mode !== "cancel" && mode !== "import_valid") throw new Error("INVALID_INPUT");
    if (!b64) throw new Error("FILE_REQUIRED");
    const buffer = Buffer.from(b64, "base64");
    if (buffer.length > 5 * 1024 * 1024) throw new Error("FILE_TOO_LARGE");
    if (!hasXlsxSignature(buffer)) throw new Error("INVALID_EXCEL");
    const deviceUuid = getDeviceUuid();
    const deviceDbId = getMeta(getDb(), "device_db_id");
    const result = await commitLocalImport(getDb(), buffer, fileName, operationId, mode as any, userId, deviceUuid, deviceDbId);
    if (result.status === "committed") void syncEngine?.syncNow("local-import");
    return { data: result };
  });

  ipcMain.handle("desktop:excel:history", async () => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    return { ...listLocalImportHistory(getDb(), userId, 20), local: true };
  });

  ipcMain.handle("desktop:excel:export", async (_e, filters: any) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const buf = await buildLocalExport(getDb(), userId, filters && typeof filters === "object" ? filters : {});
    return { base64: buf.toString("base64"), fileName: "تصدير_أذونات_الصرف_محلي.xlsx" };
  });

  ipcMain.handle("desktop:reports:permits", async (_e, filters: any) => {
    const userId = getCurrentUserId();
    if (!userId) throw new Error("NO_SESSION");
    const report = getLocalPermitReports(getDb(), userId, filters && typeof filters === "object" ? filters : {});
    return { data: report };
  });
}

app.whenReady().then(() => {
  migrateLegacyUserData();
  const dbPath = path.join(app.getPath("userData"), "data", "disbursement.sqlite");
  db = openDatabase(dbPath);
  getDeviceUuid(); // ensure device uuid exists

  syncEngine = new SyncEngine({
    db,
    apiBase: getApiBase(),
    getAuth,
    onUpdate: (status) => {
      mainWindow?.webContents.send("desktop:sync:updated", status);
    },
  });
  syncEngine.startPeriodic(60000);

  setupIpc();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // initial sync after startup
  setTimeout(() => { void syncEngine?.syncNow("startup"); }, 1500);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

let quitting = false;
app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  void (async () => {
    try {
      await syncEngine?.stop();
    } finally {
      try { db?.close(); } catch {}
      db = null;
      app.exit(0);
    }
  })();
});