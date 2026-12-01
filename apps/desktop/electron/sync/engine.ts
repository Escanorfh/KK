import type { SqliteDb } from "../db/index";
import { getSyncMeta, setSyncMeta } from "../db/index";
import { getPendingOutboxBatch, resetProcessingToPending } from "../db/outbox";
import { applyPulledReferenceData, applyPulledPermits, recordPushConflict, markPushSynced } from "../db/sync-apply";

export interface SyncAuth {
  token: string;
  userId: string;
  deviceUuid: string;
}

export interface SyncEngineOptions {
  db: SqliteDb;
  apiBase: string;
  getAuth: () => Promise<SyncAuth | null>;
  fetchFn?: typeof fetch;
  batchSize?: number;
  onUpdate?: (status: SyncStatus) => void;
}

export interface SyncStatus {
  running: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastRunAt: string | null;
  pendingCount: number;
  conflictCount: number;
  failedCount: number;
  syncedCount: number;
}

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }
function jitter(ms: number) { return Math.floor(ms * (0.7 + Math.random() * 0.6)); }

export class SyncEngine {
  private db: SqliteDb;
  private apiBase: string;
  private getAuth: () => Promise<SyncAuth | null>;
  private fetchFn: typeof fetch;
  private batchSize: number;
  private onUpdate?: (status: SyncStatus) => void;
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private backoffMs = 5000;
  private maxBackoffMs = 5 * 60 * 1000;
  private stopped = false;
  private currentSync: Promise<SyncStatus> | null = null;
  private abortController: AbortController | null = null;

  constructor(opts: SyncEngineOptions) {
    this.db = opts.db;
    this.apiBase = opts.apiBase.replace(/\/$/, "");
    this.getAuth = opts.getAuth;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.batchSize = opts.batchSize ?? 20;
    this.onUpdate = opts.onUpdate;
  }

  startPeriodic(intervalMs = 60000) {
    this.stopped = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => { void this.syncNow("periodic"); }, intervalMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.abortController?.abort();
    if (this.currentSync) {
      try { await this.currentSync; } catch { /* ignore - stop should be best-effort */ }
    }
  }

  getStatus(): SyncStatus {
    const authUserId = getSyncMeta(this.db, "last_user_id");
    const counts = authUserId ? this.getCounts(authUserId) : { pendingCount: 0, conflictCount: 0, failedCount: 0, syncedCount: 0 };
    return {
      running: this.running,
      lastSuccessAt: getSyncMeta(this.db, "last_success_at"),
      lastError: getSyncMeta(this.db, "last_error"),
      lastRunAt: getSyncMeta(this.db, "last_run_at"),
      ...counts,
    };
  }

  private getCounts(userId: string) {
    const rows = this.db.prepare(`SELECT status, COUNT(*) as c FROM outbox_operations WHERE user_id=? GROUP BY status`).all(userId) as any[];
    const c = { pendingCount: 0, conflictCount: 0, failedCount: 0, syncedCount: 0 };
    for (const r of rows) {
      if (r.status === "pending" || r.status === "processing") c.pendingCount += Number(r.c);
      if (r.status === "conflict") c.conflictCount += Number(r.c);
      if (r.status === "failed") c.failedCount += Number(r.c);
      if (r.status === "synced") c.syncedCount += Number(r.c);
    }
    return c;
  }

  private emit() { this.onUpdate?.(this.getStatus()); }

  async syncNow(_reason = "manual"): Promise<SyncStatus> {
    if (this.running) return this.currentSync ?? this.getStatus();
    if (this.stopped) return this.getStatus();

    const run = (async (): Promise<SyncStatus> => {
      this.running = true;
      this.abortController = new AbortController();
      setSyncMeta(this.db, "last_run_at", new Date().toISOString());
      this.emit();
      try {
        const auth = await this.getAuth();
        if (!auth) {
          setSyncMeta(this.db, "last_error", "لا توجد جلسة مصادقة صالحة للمزامنة");
          return this.getStatus();
        }
        if (this.stopped || this.abortController.signal.aborted) return this.getStatus();
        setSyncMeta(this.db, "last_user_id", auth.userId);
        // reset any stuck processing ops from interrupted run for this user only
        resetProcessingToPending(this.db, auth.userId);

        await this.pushPending(auth);
        if (this.stopped || this.abortController.signal.aborted) return this.getStatus();
        const pull = await this.pullChanges(auth);

        if (!pull.completed) {
          setSyncMeta(this.db, "last_error", pull.error ?? "اكتملت مزامنة جزئية؛ لا تزال هناك تغييرات قيد السحب");
          // Do not set last_success_at - pull checkpoint advanced, but sync is incomplete.
          return this.getStatus();
        }

        setSyncMeta(this.db, "last_success_at", new Date().toISOString());
        setSyncMeta(this.db, "last_error", "");
        this.backoffMs = 5000;
        return this.getStatus();
      } catch (err: any) {
        if (this.stopped || this.abortController?.signal.aborted) {
          setSyncMeta(this.db, "last_error", "تم إيقاف المزامنة قبل اكتمالها");
          return this.getStatus();
        }
        const msg = err?.message || "فشل المزامنة";
        setSyncMeta(this.db, "last_error", msg);
        this.backoffMs = Math.min(this.maxBackoffMs, Math.floor(this.backoffMs * 1.8));
        return this.getStatus();
      } finally {
        this.running = false;
        this.abortController = null;
        this.currentSync = null;
        this.emit();
      }
    })();

    this.currentSync = run;
    return run;
  }

  private async apiRequest(path: string, auth: SyncAuth, init: RequestInit) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${auth.token}`);
    headers.set("Content-Type", "application/json");
    headers.set("x-device-id", auth.deviceUuid);
    const res = await this.fetchFn(`${this.apiBase}${path}`, {
      ...init,
      headers,
      signal: this.abortController?.signal ?? init.signal,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    return { res, data };
  }

  private async pushPending(auth: SyncAuth) {
    while (true) {
      if (this.stopped || this.abortController?.signal.aborted) {
        resetProcessingToPending(this.db, auth.userId);
        return;
      }
      const batch = getPendingOutboxBatch(this.db, auth.userId, this.batchSize);
      if (batch.length === 0) return;

      // mark processing
      const ids = batch.map((b) => b.id);
      this.db.prepare(`UPDATE outbox_operations SET status='processing', last_attempt_at=datetime('now') WHERE id=?`);
      const markProc = this.db.transaction((arr: string[]) => {
        const stmt = this.db.prepare(`UPDATE outbox_operations SET status='processing', last_attempt_at=datetime('now') WHERE id=? AND status IN ('pending','failed')`);
        for (const id of arr) stmt.run(id);
      });
      markProc(ids);
      this.emit();

      const payload = {
        deviceId: auth.deviceUuid,
        operations: batch.map((op) => ({
          operationId: op.id,
          idempotencyKey: op.idempotency_key,
          entityType: op.entity_type,
          entityId: op.entity_id,
          operationType: op.operation_type,
          baseVersion: op.base_server_version,
          payload: JSON.parse(op.payload_json),
        })),
      };

      let response: any;
      let httpOk = false;
      try {
        const { res, data } = await this.apiRequest("/api/sync/push", auth, { method: "POST", body: JSON.stringify(payload) });
        response = data;
        httpOk = res.ok;
        if (res.status === 401 || res.status === 403) {
          // auth/device issue - mark processing back to pending, stop
          resetProcessingToPending(this.db, auth.userId);
          const code = data?.error?.code;
          throw new Error(code === "DEVICE_NOT_AUTHORIZED" ? "الجهاز غير مصرح للمزامنة" : "انتهت الجلسة، يرجى تسجيل الدخول مرة أخرى");
        }
        if (!res.ok) {
          // transient server error for whole batch
          resetProcessingToPending(this.db, auth.userId);
          throw new Error(data?.error?.message || `فشل دفع المزامنة (${res.status})`);
        }
      } catch (err: any) {
        // network / server error - revert processing to pending for retry later
        resetProcessingToPending(this.db, auth.userId);
        throw err;
      }

      const results: any[] = Array.isArray(response?.results) ? response.results : [];
      const byOpId = new Map(results.map((r: any) => [r.operationId, r]));
      for (const op of batch) {
        const r = byOpId.get(op.id);
        if (!r) {
          // no result - leave as pending for retry
          this.db.prepare(`UPDATE outbox_operations SET status='pending' WHERE id=?`).run(op.id);
          continue;
        }
        if (r.status === "succeeded") {
          markPushSynced(this.db, {
            opId: op.id, entityId: op.entity_id, userId: auth.userId,
            operationType: op.operation_type as any, serverPermit: r.serverPermit ?? r.server_permit ?? null,
          });
        } else if (r.status === "conflict") {
          recordPushConflict(this.db, {
            opId: op.id, entityId: op.entity_id, userId: auth.userId,
            localPayload: JSON.parse(op.payload_json),
            serverPermit: r.serverPermit ?? r.server_permit ?? null,
            baseServerVersion: op.base_server_version,
            serverVersion: r.serverVersion ?? r.server_version ?? null,
            reason: r.message || "تعارض إصدار مع الخادم",
          });
        } else {
          // permanent failure
          this.db.prepare(`UPDATE outbox_operations SET status='failed', last_error=?, retry_count=retry_count+1, server_result_json=? WHERE id=?`)
            .run(r.message || "فشل دائم", JSON.stringify(r), op.id);
          this.db.prepare(`UPDATE local_permits SET sync_state='failed', last_sync_error=? WHERE id=?`).run(r.message || "فشل دائم", op.entity_id);
        }
      }
      this.emit();
      // continue loop to push next batch
    }
  }

  private async pullChanges(auth: SyncAuth): Promise<{ completed: boolean; error?: string }> {
    const cursorKey = `pull_cursor:${auth.userId}`;
    let cursor = Number(getSyncMeta(this.db, cursorKey) || "0");
    let hasMore = true;
    for (let i = 0; i < 20; i++) { // bounded pages per run
      if (this.stopped || this.abortController?.signal.aborted) {
        return { completed: false, error: "تم إيقاف المزامنة قبل اكتمال السحب" };
      }
      const { res, data } = await this.apiRequest(`/api/sync/pull?cursor=${cursor}&limit=100&deviceId=${encodeURIComponent(auth.deviceUuid)}`, auth, { method: "GET" });
      if (res.status === 401 || res.status === 403) {
        throw new Error(data?.error?.message || "انتهت الجلسة، يرجى تسجيل الدخول مرة أخرى");
      }
      if (!res.ok) throw new Error(data?.error?.message || `فشل سحب التغييرات (${res.status})`);

      const payload = data?.data ?? data;
      const nextCursor = Number(payload?.nextCursor ?? cursor);
      hasMore = Boolean(payload?.hasMore);
      const permits = Array.isArray(payload?.permits) ? payload.permits : [];
      const items = Array.isArray(payload?.items) ? payload.items : [];
      const refData = payload?.referenceData ?? {};

      const tx = this.db.transaction(() => {
        applyPulledReferenceData(this.db, refData);
        applyPulledPermits(this.db, permits, items, auth.userId);
        // advance checkpoint only after successful local apply
        if (Number.isFinite(nextCursor) && nextCursor >= cursor) {
          setSyncMeta(this.db, cursorKey, String(nextCursor));
        }
      });
      tx();

      cursor = nextCursor;
      this.emit();
      if (!hasMore) return { completed: true };
    }
    if (hasMore) {
      return { completed: false, error: "اكتملت مزامنة جزئية؛ لا تزال هناك تغييرات قيد السحب" };
    }
    return { completed: true };
  }
}