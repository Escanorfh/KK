import api, { getProjectScoped, isOfflineError } from "@/lib/api";
import { queueWrite, type Queued } from "@/lib/offline/queue";
import type { Equipment, EquipmentCategory, Paginated, TrackingMode } from "@/types";

export async function lookupEquipment(code: string) {
  const { data } = await api.get<Equipment[]>("/equipments/lookup", { params: { code } });
  return data;
}

export async function createEquipment(payload: {
  code: string;
  name: string;
  projectId?: number | null;
  sectorId?: number | null;
  categoryId?: number | null;
  trackingMode?: TrackingMode;
  trackingModeConfirmed?: boolean;
}) {
  const { data } = await api.post<Equipment>("/equipments", payload);
  return data;
}

export interface RegisterEquipmentPayload {
  code: string;
  name: string;
  categoryId?: number | null;
  /** خيار «أخرى»: اسم فئة جديدة تُضاف إلى قائمة الفئات. */
  newCategoryName?: string;
  trackingMode?: TrackingMode;
  trackingModeConfirmed?: boolean;
  projectId: number;
  sectorId?: number | null;
  meterHours?: number | null;
  meterKm?: number | null;
}

export interface RegisterEquipmentResponse {
  equipment: Equipment & { createdAt?: string };
  meterReset: MeterReset | null;
  /** الرقم التسلسلي المولّد = كود المشروع × 1,000,000 + عدّاد المشروع. */
  serialNumber: number | null;
  baselineDate: string | null;
  categoryCreated?: boolean;
  /** هل اتسجّل صف التخصيص التاريخي؟ false لو جدول السجل لسه مااتعملش في القاعدة. */
  assignmentRecorded?: boolean;
  assignmentWarning?: string | null;
  assignment: {
    projectId: number;
    sectorId: number | null;
    projectSectorId: number | null;
    effectiveFrom: string;
    sourceSystem: string;
  } | null;
}

/** ROOT-only: تسجيل معدة جديدة مع المشروع والقطاع وآخر قراءة للعداد. */
export async function registerEquipment(payload: RegisterEquipmentPayload): Promise<RegisterEquipmentResponse | Queued> {
  try {
    const { data } = await api.post<RegisterEquipmentResponse>(
      "/equipments/register",
      payload
    );
    return data;
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    await queueWrite({
      kind: `تسجيل معدة جديدة «${payload.code}»`,
      method: "post",
      url: "/equipments/register",
      data: payload,
    });
    return { queued: true };
  }
}

/** الرقم التسلسلي القادم للمشروع — يُعرض في صفحة التسجيل قبل الحفظ. */
export interface NextSerialResponse {
  serialNumber: number | null;
  seq: number | null;
  reason: "PROJECT_CODE_NOT_NUMERIC" | "SERIAL_LIMIT_REACHED" | null;
}

export async function nextSerial(projectId: number) {
  const { data } = await api.get<NextSerialResponse>("/equipments/next-serial", {
    params: { projectId },
  });
  return data;
}

export async function updateEquipment(
  id: number,
  payload: Partial<{
    code: string;
    name: string;
    projectId: number | null;
    sectorId: number | null;
    categoryId: number | null;
    trackingMode: TrackingMode;
    trackingModeConfirmed: boolean;
  }>
): Promise<Equipment | Queued> {
  try {
    const { data } = await api.put<Equipment>(`/equipments/${id}`, payload);
    return data;
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    await queueWrite({
      kind: `تعديل المعدة رقم ${id}`,
      method: "put",
      url: `/equipments/${id}`,
      data: payload,
    });
    return { queued: true };
  }
}

/**
 * ROOT/ADMIN: إخراج المعدة من المشروع من تاريخ معيّن.
 * يحذف سجلات اليومية من ذلك التاريخ وما بعده فقط، وتبقى السجلات السابقة.
 */
export async function removeEquipmentFromDate(id: number, date: string) {
  const { data } = await api.post<{ equipmentId: number; fromDate: string; removedLogs: number }>(
    `/equipments/${id}/remove-from-date`,
    { date }
  );
  return data;
}

export async function listCategories() {
  const { data } = await api.get<EquipmentCategory[]>("/equipments/categories");
  return data;
}

export async function createCategory(payload: {
  name: string;
  codePrefixes?: string[];
  defaultTrackingMode?: TrackingMode;
}) {
  const { data } = await api.post<EquipmentCategory>("/equipments/categories", payload);
  return data;
}

export async function updateCategory(
  id: number,
  payload: Partial<{
    name: string;
    codePrefixes: string[];
    defaultTrackingMode: TrackingMode;
  }>
) {
  const { data } = await api.put<EquipmentCategory>(`/equipments/categories/${id}`, payload);
  return data;
}

export async function deleteCategory(id: number) {
  const { data } = await api.delete<{ message: string }>(`/equipments/categories/${id}`);
  return data;
}

export interface TrackingReviewRow {
  equipmentId: number;
  code: string;
  name: string;
  projectName: string | null;
  categoryId: number | null;
  categoryName: string | null;
  trackingMode: TrackingMode;
  trackingModeOverridden: boolean;
  trackingModeConfirmed: boolean;
  hasHoursData: boolean;
  hasKmData: boolean;
  issues: string[];
}

export interface TrackingReview {
  rows: TrackingReviewRow[];
  summary: { total: number; review: number; unconfirmed: number };
}

export async function getTrackingReview() {
  const data = await getProjectScoped<TrackingReview>("/equipments/tracking-review");
  return data;
}

export async function confirmAllTracking() {
  const { data } = await api.post<{ total: number; classified: number; confirmed: number }>(
    "/equipments/confirm-tracking"
  );
  return data;
}

export interface MeterReset {
  id: number;
  equipmentId: number;
  date: string;
  hours: number | null;
  km: number | null;
  notes: string | null;
  createdAt: string;
}

export async function listMeterResets(equipmentId: number) {
  const data = await getProjectScoped<MeterReset[]>(`/equipments/${equipmentId}/meter-resets`);
  return data;
}

export async function createMeterReset(
  equipmentId: number,
  payload: { date: string; hours?: number | null; km?: number | null; notes?: string | null }
): Promise<MeterReset | Queued> {
  try {
    const { data } = await api.post<MeterReset>(`/equipments/${equipmentId}/meter-resets`, payload);
    return data;
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    await queueWrite({
      kind: `تصفير عداد معدة رقم ${equipmentId} (${payload.date})`,
      method: "post",
      url: `/equipments/${equipmentId}/meter-resets`,
      data: payload,
    });
    return { queued: true };
  }
}

export interface EquipmentAssignment {
  id: number;
  projectId: number | null;
  sectorId: number | null;
  projectSectorId: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  sourceSystem: string;
  sourceReference: string | null;
  project?: { id: number; code?: string | null; name: string } | null;
  sector?: { id: number; name: string } | null;
}

export async function listAssignments(equipmentId: number) {
  const data = await getProjectScoped<EquipmentAssignment[]>(`/equipments/${equipmentId}/assignments`);
  return data;
}

export async function listEquipments(params: Record<string, unknown> = {}) {
  const data = await getProjectScoped<Paginated<Equipment>>("/equipments", { params });
  return data;
}

export interface LastMeter {
  recordId: number;
  date: string;
  meter: number;
}

export async function getLastMeter(equipmentId: number, before?: string) {
  const data = await getProjectScoped<LastMeter | null>(`/equipments/${equipmentId}/last-meter`, {
    params: before ? { before } : {},
  });
  return data;
}

export interface ManagersSyncResult {
  fetched: number;
  created: number;
  updated: number;
  unchanged: number;
  projects: { id: number; name: string }[];
  sectors: number;
  errors: { code: string | null; message: string }[];
}

export async function syncEquipmentsFromManagers() {
  const { data } = await api.post<ManagersSyncResult>("/equipments/sync-managers");
  return data;
}
