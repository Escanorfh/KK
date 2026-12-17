import api, { getProjectScoped, isOfflineError } from "@/lib/api";
import { queueWrite, type Queued } from "@/lib/offline/queue";
import type { DailyLog, DayGridResponse, Paginated, ReviewRequest } from "@/types";

export interface DailyLogPayload {
  id?: number;
  date: string;
  equipmentId: number;
  endMeter?: number | null;
  operatingHours?: number | null;
  diesel?: number | null;
  productivityType?: string | null;
  productivityCount?: number | null;
  condition?: "GOOD" | "BROKEN" | "STOPPED" | null;
  conditionNote?: string | null;
  notes?: string | null;
  clientRequestId?: string;
  context?: {
    projectId?: number | null;
    projectCode?: string | null;
    sectorId?: number | null;
    projectName?: string | null;
    sectorName?: string | null;
    equipmentCode?: string | null;
    equipmentName?: string | null;
    contextSource?: "SNAPSHOT" | "UNKNOWN";
    capturedAt?: string;
    capturedOffline?: boolean;
    attestation?: string | null;
  };
}

export async function saveDailyLog(
  payload: DailyLogPayload
): Promise<{ record: DailyLog; updated: boolean } | { pendingReview: true; review: ReviewRequest } | Queued> {
  try {
    const { data } = await api.post<{ record: DailyLog; updated: boolean; pendingReview?: boolean; review?: ReviewRequest }>(
      "/dailylogs",
      payload,
    );
    if (data.pendingReview && data.review) return { pendingReview: true, review: data.review };
    return data as { record: DailyLog; updated: boolean };
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    await queueWrite({
      kind: `يومية معدة رقم ${payload.equipmentId} — ${payload.date}`,
      method: "post",
      url: "/dailylogs",
      data: payload,
    });
    return { queued: true };
  }
}

export async function listDailyLogs(params: Record<string, unknown> = {}) {
  const data = await getProjectScoped<Paginated<DailyLog>>("/dailylogs", { params });
  return data;
}

/** شبكة اليوم: كل معدات النطاق + سجل اليوم + آخر سجل سابق في طلب واحد */
export async function getDayGrid(params: { date: string; projectId?: number; sectorId?: number }) {
  const data = await getProjectScoped<DayGridResponse>("/dailylogs/grid", { params });
  return data;
}

/** أنواع الإنتاجية المستخدمة سابقًا — كاقتراحات في خانة النوع */
export async function productivityTypes() {
  const { data } = await api.get<string[]>("/dailylogs/productivity-types");
  return data;
}
export async function listAllDailyLogs(params: Record<string, unknown> = {}) {
  const data = await getProjectScoped<{ data: DailyLog[]; total: number }>("/dailylogs/all", {
    params,
  });
  return data;
}

export async function exportDailyLogs(params: Record<string, unknown> = {}) {
  const { data } = await api.get<Blob>("/dailylogs/export", {
    params,
    responseType: "blob",
  });
  return data;
}
