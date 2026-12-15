// Desktop افتراضياً: السيرفر المنشور على Vercel (لا حاجة لباك إند محلي).
// الوضع المحلي SQLite يُفعَّل فقط بـ EFMS_DESKTOP_SQLITE=1 عند تشغيل Electron
// (main.cjs يمرّرها للـ preload عبر متغير بيئة العملية) — عندها فقط نوجه لـ localhost:5000.
try {
  const localSqlite = process.env.EFMS_DESKTOP_SQLITE === "1";
  if (localSqlite) {
    window.__EFMS_LOCAL_SQLITE__ = true;
    localStorage.setItem("efms_server_url", "http://localhost:5000");
  } else {
    try { localStorage.removeItem("efms_server_url"); } catch (e) {}
  }
} catch (e) {}

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  fetch: async (url, options) => {
    const result = await ipcRenderer.invoke("fetch-data", { url, options });
    return result;
  },
  /** معلومات وضع سطح المكتب (SQLite المحلي/الوضع) — IPC محدد وآمن، بلا SQL */
  desktopInfo: async () => {
    return ipcRenderer.invoke("efms:desktop-info");
  },
});
