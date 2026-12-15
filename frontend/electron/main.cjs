// نقطة تشغيل تطبيق سطح المكتب: يقدّم مجلد dist/ عبر خادم محلي ثم يفتحه في نافذة Electron
// نستخدم خادم HTTP بدل file:// لأن التوجيه يعتمد على BrowserRouter ومسارات الأصول المطلقة
try {
  require("node:fs").writeFileSync("C:\\Users\\Nour\\AppData\\Local\\Temp\\EFMS_ENTRY_PROOF.txt", "PROOF_AT_" + new Date().toISOString() + "\n");
} catch(e) {}
const { app, BrowserWindow, Menu, shell, ipcMain } = require("electron");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const url = require("node:url");

const DIAG_LOG = path.join(require("node:os").tmpdir(), "efms-diagnostic.log");
function diagLog(msg) {
  try {
    fs.appendFileSync(DIAG_LOG, `[${new Date().toISOString()}] ${msg}\n`);
  } catch (e) {}
}

// ── SQLite local mode (الخطة 5): EFMS_MODE=desktop يفعّل Backend محلي SQLite ──
// القاعدة في userData (خارج مجلد التثبيت) وتبقى بعد التحديث/إعادة التثبيت فوقها.
// عند غياب EFMS_MODE يبقى التشغيل الحالي (واجهة + /api على السيرفر البعيد) كما هو — لا كسر.
const SQLITE_DIR = () => {
  try {
    return app.getPath("userData");
  } catch {
    return path.join(require("node:os").tmpdir(), "efms-data");
  }
};
const LOCAL_BACKEND_PORT = 5000;
let localBackendProc = null;

function getDesktopEnv() {
  const dir = SQLITE_DIR();
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {}
  diagLog(`DESKTOP_SQLITE_DIR: ${dir}`);
  return {
    ...process.env,
    EFMS_MODE: "desktop",
    EFMS_SQLITE_DIR: dir,
    PORT: String(LOCAL_BACKEND_PORT),
    JWT_SECRET: process.env.EFMS_DESKTOP_JWT_SECRET || "efms-desktop-local-dev-secret-change-me",
  };
}

async function startLocalBackendIfNeeded() {
  if (process.env.EFMS_DESKTOP_SQLITE !== "1") {
    diagLog("DESKTOP_SQLITE: disabled (set EFMS_DESKTOP_SQLITE=1 to enable local SQLite backend)");
    return;
  }
  const { spawn } = require("node:child_process");
  // مسار Backend المُبنى داخل الحزمة (sync-desktop يبنيه مسبقاً) أو مجلد التطوير
  const candidates = [
    path.join(__dirname, "..", "..", "backend", "dist", "server.js"),
    path.join(process.resourcesPath || "", "backend", "dist", "server.js"),
    path.join(__dirname, "..", "backend-dist", "server.js"),
  ];
  const entry = candidates.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
  if (!entry) {
    diagLog("DESKTOP_SQLITE: backend build not found (backend/dist/server.js missing) — skipping local backend, remote API remains");
    return;
  }
  diagLog(`DESKTOP_SQLITE: starting local backend ${entry} on ${LOCAL_BACKEND_PORT}`);
  try {
    localBackendProc = spawn(process.execPath, [entry], {
      env: getDesktopEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    localBackendProc.stdout.on("data", (d) => diagLog(`LOCAL_BE: ${String(d).trim().slice(0, 200)}`));
    localBackendProc.stderr.on("data", (d) => diagLog(`LOCAL_BE_ERR: ${String(d).trim().slice(0, 300)}`));
    localBackendProc.on("exit", (code) => diagLog(`LOCAL_BE_EXIT: ${code}`));
  } catch (err) {
    diagLog(`DESKTOP_SQLITE_START_FAILED: ${err && err.message ? err.message : String(err)}`);
  }
}

function stopLocalBackend() {
  if (localBackendProc) {
    try { localBackendProc.kill(); } catch (e) {}
    localBackendProc = null;
  }
}

// IPC آمن ومحدد (الخطة 5.2): معلومات وضع سطح المكتب فقط — بلا SQL للـ Renderer
ipcMain.handle("efms:desktop-info", () => {
  return {
    mode: process.env.EFMS_DESKTOP_SQLITE === "1" ? "desktop-sqlite" : "web-remote",
    sqliteDir: process.env.EFMS_DESKTOP_SQLITE === "1" ? SQLITE_DIR() : null,
    localBackendPort: LOCAL_BACKEND_PORT,
    appVersion: (() => { try { return app.getVersion(); } catch { return "unknown"; } })(),
  };
});
diagLog("MAIN_PROCESS_BOOT: electron ver=" + process.versions.electron);
process.on("uncaughtException", (err) => {
  diagLog(`UNCAUGHT_EXCEPTION: ${err ? err.stack || err.message : err}`);
});
process.on("unhandledRejection", (reason) => {
  diagLog(`UNHANDLED_REJECTION: ${reason ? reason.stack || reason.message : reason}`);
});

const DIST = path.join(__dirname, "..", "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function readFileSafe(absPath) {
  try {
    return fs.readFileSync(absPath);
  } catch {
    return null;
  }
}

function send(res, status, body, type) {
  res.writeHead(status, { "content-type": type, "cache-control": "no-cache" });
  res.end(body);
}

function handler(req, res) {
  let pathname = "/";
  try {
    pathname = decodeURIComponent(url.parse(req.url).pathname || "/");
  } catch {
    return send(res, 400, "bad request", "text/plain; charset=utf-8");
  }

  // منع الخروج من مجلد dist
  const target = path.join(DIST, pathname);
  diagLog(`HTTP_REQ: ${req.method} ${pathname} -> target: ${target}`);
  if (target !== DIST && !target.startsWith(DIST + path.sep)) {
    diagLog(`HTTP_403_FORBIDDEN: ${target}`);
    return send(res, 403, "forbidden", "text/plain; charset=utf-8");
  }

  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    diagLog(`HTTP_200_FILE: ${target}`);
    return send(res, 200, readFileSafe(target), MIME[path.extname(target).toLowerCase()] || "application/octet-stream");
  }

  // أروضة الـ SPA: أي مسار غير ملف حقيقي يرجّع الصفحة الرئيسية
  const index = readFileSafe(path.join(DIST, "index.html"));
  if (!index) {
    diagLog(`HTTP_500_NO_INDEX: ${path.join(DIST, "index.html")}`);
    return send(res, 500, "لم يتم بناء الواجهة — شغّل npm run build قبل تشغيل التطبيق", "text/plain; charset=utf-8");
  }
  diagLog(`HTTP_200_SPA_FALLBACK: ${pathname}`);
  return send(res, 200, index, MIME[".html"]);
}

/**
 * منفذ ثابت إلزامي (Authoritative Desktop Origin):
 * http://127.0.0.1:43124
 * التخزين المحلي (token + طابور الأوفلاين IndexedDB) مقيّد تماماً بهذا الـ Origin.
 * يُمنع منعاً باتاً الانتقال لأي منفذ بديل أو منفذ عشوائي (0).
 */
const AUTHORITATIVE_PORT = 43124;

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    let resolved = false;

    const onError = (err) => {
      server.removeListener("listening", onListening);
      if (!resolved) {
        resolved = true;
        reject(err);
      }
    };

    const onListening = () => {
      server.removeListener("error", onError);
      if (!resolved) {
        resolved = true;
        resolve(server);
      }
    };

    server.once("error", onError);
    server.once("listening", () => {
      diagLog(`SERVER_LISTENING_PORT: ${AUTHORITATIVE_PORT}`);
      onListening();
    });
    diagLog(`SERVER_STARTING_ON_PORT: ${AUTHORITATIVE_PORT}`);
    server.listen(AUTHORITATIVE_PORT, "127.0.0.1");
  });
}

let mainWindow = null;
let activeServer = null;

function showPortConflictDialog() {
  const { dialog } = require("electron");
  const message =
    "تعذّر تشغيل نظام قاصد خير لأن المنفذ الأساسي (43124) مستخدم بواسطة برنامج آخر. " +
    "حفاظاً على بياناتك المحلية، لن يتم تشغيل التطبيق باستخدام منفذ بديل. " +
    "أغلق البرنامج الذي يستخدم المنفذ ثم حاول تشغيل EFMS مرة أخرى.";
  dialog.showErrorBox("تعذر بدء تشغيل EFMS", message);
}

function showUnexpectedServerError(err) {
  const { dialog } = require("electron");
  dialog.showErrorBox(
    "خطأ في خادم الواجهة المحلي",
    `حدث خطأ غير متوقع أثناء تشغيل خادم الواجهة المحلي:\n${err && err.message ? err.message : String(err)}`
  );
}

// معالج جلب البيانات من السيرفر عبر Node.js في Main Process (يتجاوز قيود الـ Renderer/CORS)
// مهم: https تُستخدم بـ https.request الحقيقي وإلا فشل كل إرسال لسيرفر Vercel الآمن.
ipcMain.handle("fetch-data", async (_event, { url, options }) => {
  try {
    const u = new URL(url);
    const isHttps = u.protocol === "https:";
    const lib = isHttps ? require("node:https") : http;
    const headers = { ...(options?.headers || {}) };
    const bodyData = options?.data !== undefined ? JSON.stringify(options.data) : undefined;
    if (bodyData !== undefined) {
      headers["Content-Type"] = headers["Content-Type"] || "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(bodyData));
    }
    const reqOptions = {
      hostname: u.hostname,
      port: u.port || (isHttps ? "443" : "80"),
      path: u.pathname + u.search,
      method: options?.method || "GET",
      headers,
      timeout: 30000,
    };

    return new Promise((resolve, reject) => {
      const req = lib.request(reqOptions, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          const text = buffer.toString("utf8");
          let parsed = null;
          try { parsed = JSON.parse(text); } catch { parsed = text; }
          if (options?.responseType === "blob") {
            resolve({ __efmsHttp: true, status: res.statusCode, statusText: res.statusMessage || "", headers: res.headers, data: buffer.toString("base64"), _blob: true });
          } else {
            resolve({ __efmsHttp: true, status: res.statusCode, statusText: res.statusMessage || "", headers: res.headers, data: parsed });
          }
        });
      });
      req.on("error", (err) => reject(err.message || String(err)));
      req.on("timeout", () => {
        req.destroy();
        reject("Request timed out");
      });
      if (bodyData !== undefined) req.write(bodyData);
      req.end();
    });
  } catch (err) {
    throw new Error(err?.message || String(err));
  }
});

async function startApplication() {
  let server;
  try {
    server = await startServer();
  } catch (err) {
    if (err && err.code === "EADDRINUSE") {
      showPortConflictDialog();
    } else {
      showUnexpectedServerError(err);
    }
    app.quit();
    return;
  }

  activeServer = server;
  const entry = `http://127.0.0.1:${AUTHORITATIVE_PORT}/`;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: "#0f172a",
    title: "EFMS — متابعة المعدات والصيانة",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.webContents.on("did-fail-load", (event, errorCode, errorDescription, validatedURL) => {
    diagLog(`RENDERER_DID_FAIL_LOAD: code=${errorCode} desc=${errorDescription} url=${validatedURL}`);
  });
  mainWindow.webContents.on("render-process-gone", (event, details) => {
    diagLog(`RENDER_PROCESS_GONE: reason=${details.reason} exitCode=${details.exitCode}`);
  });
  mainWindow.webContents.on("console-message", (event, level, message, line, sourceId) => {
    diagLog(`RENDERER_CONSOLE: [lvl ${level}] ${message} (${sourceId}:${line})`);
  });

  Menu.setApplicationMenu(null);
  mainWindow.once("ready-to-show", () => {
    if (mainWindow) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url: link }) => {
    shell.openExternal(link);
    return { action: "deny" };
  });

  // مسح تسجيلات Service Worker وكاش أصوله فقط (دون IndexedDB أو localStorage) حتى لا يقدّم SW القديم حزمة قديمة معطوبة عند أول تشغيل بعد التحديث؛ الخادم المحلي هو مصدر الحقيقة دائماً
  try {
    await mainWindow.webContents.session.clearStorageData({
      origin: `http://127.0.0.1:${AUTHORITATIVE_PORT}`,
      storages: ["serviceworkers", "cachestorage"],
    });
  } catch {
    // فشل التنظيف لا يمنع التشغيل
  }

  try {
    await mainWindow.loadURL(entry);
  } catch (err) {
    // نافذة أغلقت أثناء التحميل أو حدث خطأ في الشبكة
    console.error("Failed to load application URL:", err);
  }

  // [DIAGNOSTIC] فتح DevTools لرؤية أخطاء الـ renderer — يجب إزالته قبل الإصدار النهائي
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void startLocalBackendIfNeeded();
    void startApplication();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0 && activeServer) {
        void startApplication();
      }
    });
  });

  app.on("window-all-closed", () => {
    stopLocalBackend();
    if (activeServer) {
      activeServer.close();
      activeServer = null;
    }
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  app.on("will-quit", () => {
    stopLocalBackend();
    if (activeServer) {
      activeServer.close();
      activeServer = null;
    }
  });
}
