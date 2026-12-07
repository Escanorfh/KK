import api, { getProjectScoped, isOfflineError } from "@/lib/api";
import { queueWrite, type Queued } from "@/lib/offline/queue";
import type { Paginated } from "@/types";

export interface Transfer {
  id: number;
  equipmentId: number;
  equipment?: { code: string; name: string };
  fromProject?: { id: number; name: string } | null;
  fromSector?: { id: number; name: string } | null;
  toProject: { id: number; name: string };
  toSector?: { id: number; name: string } | null;
  transferDate: string;
  reason?: string | null;
  notes?: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "COMPLETED" | "CANCELLED";
  submittedBy?: { name: string };
  reviewedBy?: { name: string } | null;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
  createdAt: string;
}

export async function listTransfers(params: Record<string, unknown> = {}) {
  const data = await getProjectScoped<Paginated<Transfer>>("/transfers", { params });
  return data;
}
export async function getTransfer(id: number) {
  const data = await getProjectScoped<Transfer>(`/transfers/${id}`);
  return data;
}
export async function getTransferStats() {
  const data = await getProjectScoped<{ total: number; pending: number; approved: number; completed: number; rejected: number }>("/transfers/stats");
  return data;
}
export async function createTransfer(payload: Record<string, unknown>): Promise<Transfer | Queued> {
  try {
    const { data } = await api.post<Transfer>("/transfers", payload);
    return data;
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    await queueWrite({
      kind: `نقل معدة رقم ${String(payload.equipmentId ?? "؟")}`,
      method: "post",
      url: "/transfers",
      data: payload,
    });
    return { queued: true };
  }
}
export async function approveTransfer(id: number, payload: Record<string, unknown>) {
  const { data } = await api.post<Transfer>(`/transfers/${id}/approve`, payload);
  return data;
}
export async function rejectTransfer(id: number, reason: string) {
  const { data } = await api.post<Transfer>(`/transfers/${id}/reject`, { reason });
  return data;
}
export async function cancelTransfer(id: number) {
  const { data } = await api.post<Transfer>(`/transfers/${id}/cancel`);
  return data;
}
