import { contextBridge, ipcRenderer } from "electron";

type Channel =
  | "desktop:info"
  | "desktop:auth:setSession"
  | "desktop:auth:clearSession"
  | "desktop:auth:getSession"
  | "desktop:permits:list"
  | "desktop:permits:get"
  | "desktop:permits:create"
  | "desktop:permits:update"
  | "desktop:permits:delete"
  | "desktop:refdata:list"
  | "desktop:sync:now"
  | "desktop:sync:status"
  | "desktop:outbox:list"
  | "desktop:conflicts:list"
  | "desktop:conflicts:resolveKeepServer"
  | "desktop:conflicts:resolveApplyLocal"
  | "desktop:excel:template"
  | "desktop:excel:preview"
  | "desktop:excel:commit"
  | "desktop:excel:history"
  | "desktop:excel:export"
  | "desktop:reports:permits";

function invoke(channel: Channel, ...args: unknown[]) {
  return ipcRenderer.invoke(channel, ...args);
}

contextBridge.exposeInMainWorld("desktop", {
  version: "0.2.0",
  isDesktop: true,
  info: () => invoke("desktop:info"),
  auth: {
    setSession: (payload: unknown) => invoke("desktop:auth:setSession", payload),
    clearSession: () => invoke("desktop:auth:clearSession"),
    getSession: () => invoke("desktop:auth:getSession"),
  },
  permits: {
    list: (filters?: unknown) => invoke("desktop:permits:list", filters ?? {}),
    get: (id: string) => invoke("desktop:permits:get", id),
    create: (input: unknown) => invoke("desktop:permits:create", input),
    update: (id: string, input: unknown) => invoke("desktop:permits:update", { id, input }),
    remove: (id: string, baseServerVersion?: number | null) => invoke("desktop:permits:delete", { id, baseServerVersion }),
  },
  refData: {
    list: (kind: string) => invoke("desktop:refdata:list", kind),
  },
  sync: {
    now: () => invoke("desktop:sync:now"),
    status: () => invoke("desktop:sync:status"),
  },
  outbox: {
    list: (limit?: number) => invoke("desktop:outbox:list", limit ?? 100),
  },
  conflicts: {
    list: () => invoke("desktop:conflicts:list"),
    resolveKeepServer: (conflictId: string) => invoke("desktop:conflicts:resolveKeepServer", conflictId),
    resolveApplyLocal: (conflictId: string) => invoke("desktop:conflicts:resolveApplyLocal", conflictId),
  },
  excel: {
    template: () => invoke("desktop:excel:template"),
    preview: (payload: unknown) => invoke("desktop:excel:preview", payload),
    commit: (payload: unknown) => invoke("desktop:excel:commit", payload),
    history: () => invoke("desktop:excel:history"),
    export: (filters?: unknown) => invoke("desktop:excel:export", filters ?? {}),
  },
  reports: {
    permits: (filters?: unknown) => invoke("desktop:reports:permits", filters ?? {}),
  },
});
