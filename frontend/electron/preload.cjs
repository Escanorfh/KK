// Desktop: point the frontend at the LOCAL EFMS backend (localhost:5000).
// The Electron app runs from http://127.0.0.1:43124, but the backend runs on port 5000.
try {
  localStorage.setItem("efms_server_url", "http://localhost:5000");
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
