export type Role = "ROOT" | "ADMIN" | "MANAGER" | "USER" | "GPS";

export type TrackingMode = "HOURS" | "KM" | "BOTH";

export interface EquipmentCategory {
  id: number;
  name: string;
  codePrefixes: string[];
  defaultTrackingMode: TrackingMode;
  _count?: { equipment: number };
}

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  projects?: { id: number; name: string }[];
  sectors?: { id: number; name: string }[];
}

export interface Project {
  id: number;
  code?: string | null;
  name: string;
  description?: string | null;
  /** عدّاد المعدات من شيت الـ day (آخر يوم مسجل) — لو مفيش سجل يومي يرجع للإسناد الحالي */
  activeEquipment?: number;
  _count?: { equipment: number; sectors: number };
}

/**
 * صف ربط قطاع بمشروع كما يرجّعه السيرفر داخل `projects`.
 * - `id` بيكون `null` في صف التوافق الانتقالي للقطاع القديم (GET /sectors/:id/projects).
 * - القائمة مقيّدة بنطاق المستخدم، فمش كل الروابط مكشوفة لكل المستخدمين.
 * - وجود الروابط أو طولها مش مصدر حقيقة للعضوية؛ العضوية تُطلب من السيرفر.
 */
export interface ProjectSector {
  id: number | null;
  projectId: number;
  active: boolean;
  project?: { id: number; code?: string | null; name: string } | null;
  /** يظهر فقط في صف التوافق الانتقالي (قطاع قديم بلا أي صفوف ربط) */
  legacy?: boolean;
}

export interface Sector {
  id: number;
  /**
   * العمود القديم — أصل تاريخي مش مصدر حقيقة للعضوية.
   * السيرفر بيسمح بـ null للقطاعات المشتركة/القديمة.
   */
  projectId: number | null;
  name: string;
  /** معرّف قطاع نظام المدرين (room_id) — null يعني القطاع غير مربوط، فالإرسال يتمنع */
  managersRoomId?: number | null;
  managersRoomTitle?: string | null;
  /** عدّاد المعدات من شيت الـ day (آخر يوم مسجل) — لو مفيش سجل يومي يرجع للإسناد الحالي */
  activeEquipment?: number;
}

export interface Equipment {
  id: number;
  code: string;
  name: string;
  /** رقم تسلسلي مولّد تلقائيًا = كود المشروع × 1,000,000 + عدّاد المشروع. */
  serialNumber?: number | null;
  projectId?: number | null;
  sectorId?: number | null;
  categoryId?: number | null;
  trackingMode: TrackingMode;
  trackingModeOverridden: boolean;
  trackingModeConfirmed: boolean;
  category?: { id: number; name: string; defaultTrackingMode: TrackingMode } | null;
  project?: { id: number; code?: string | null; name: string } | null;
  sector?: { id: number; name: string } | null;
  _count?: { dailyLogs: number; maintenance: number; faults: number };
  attestation?: string | null;
}

export interface DailyLog {
  id: number;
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
  projectId?: number | null;
  sectorId?: number | null;
  contextSource?: string | null;
  projectCode?: string | null;
  projectName?: string | null;
  sectorName?: string | null;
  equipmentCode?: string | null;
  equipmentName?: string | null;
  equipment: {
    id: number;
    code: string;
    name: string;
    serialNumber?: number | null;
    trackingMode: TrackingMode;
    project?: { id: number; code?: string | null; name: string } | null;
    sector?: { id: number; name: string } | null;
  };
  user?: { id: number; name: string } | null;
}
/** شبكة إدخال صفحة اليوم — صف لكل معدة مع سجل اليوم وآخر سجل سابق */
export interface DayGridPrevious {
  id: number;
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
}

export interface DayGridEntry {
  equipment: {
    id: number;
    code: string;
    name: string;
    trackingMode: TrackingMode;
    projectId?: number | null;
    sectorId?: number | null;
    project?: { id: number; code?: string | null; name: string } | null;
    sector?: { id: number; name: string } | null;
  };
  today: DailyLog | null;
  previous: DayGridPrevious | null;
  baseline: { date: string; meter: number; source: "LOG" | "RESET" } | null;
}

export interface DayGridResponse {
  date: string;
  lastLogDate: string | null;
  total: number;
  recordedToday: number;
  entries: DayGridEntry[];
}

export interface WorkPart {
  id?: number;
  name: string;
  code?: string | null;
  qty?: number | null;
  notes?: string | null;
}

export interface PartSchedule {
  id: number;
  equipmentId: number;
  partName: string;
  interval: number;
  unit: string;
  notes?: string | null;
}

export interface Maintenance {
  id: number;
  workOrderNo?: number | null;
  date: string;
  endDate?: string | null;
  equipmentId: number;
  workType: "MAINTENANCE" | "REPAIR";
  orderType?: string | null;
  maintenanceType?: string | null;
  workshop?: string | null;
  description?: string | null;
  action?: string | null;
  meterReading?: number | null;
  kmMeter?: number | null;
  downtime?: number | null;
  status: "NEW" | "IN_PROGRESS" | "DONE" | "WAITING_PARTS";
  notes?: string | null;
  projectId?: number | null;
  sectorId?: number | null;
  contextSource?: string | null;
  projectCode?: string | null;
  projectName?: string | null;
  sectorName?: string | null;
  equipmentCode?: string | null;
  equipmentName?: string | null;
  workParts?: WorkPart[];
  equipment: {
    id: number;
    code: string;
    name: string;
    trackingMode: TrackingMode;
    trackingModeConfirmed: boolean;
    project?: { id: number; code?: string | null; name: string } | null;
    sector?: { id: number; name: string } | null;
  };
  user?: { id: number; name: string } | null;
}

export interface Fault {
  id: number;
  date: string;
  equipmentId: number;
  description: string;
  cause?: string | null;
  faultType?: string | null;
  downtimeHours?: number | null;
  actionTaken?: string | null;
  status: "NEW" | "IN_PROGRESS" | "DONE" | "WAITING_PARTS";
  equipment: {
    id: number;
    code: string;
    name: string;
    project?: { id: number; code?: string | null; name: string } | null;
    sector?: { id: number; name: string } | null;
  };
}

export type ReviewStatus = "PENDING_REVIEW" | "APPROVED" | "REJECTED";

export type ReviewEntity = "dailylog" | "maintenance" | "repairorder" | "needrequest";

export interface ReviewRequest {
  id: number;
  entity: ReviewEntity;
  status: ReviewStatus;
  clientRequestId?: string | null;
  submittedById: number;
  submittedBy?: { name: string } | null;
  submittedAt: string;
  reviewedById?: number | null;
  reviewedBy?: { name: string } | null;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
  submittedData: Record<string, unknown>;
  reviewedData?: Record<string, unknown> | null;
  equipmentId?: number | null;
  projectId?: number | null;
  sectorId?: number | null;
  projectName?: string | null;
  sectorName?: string | null;
  equipmentCode?: string | null;
  equipmentName?: string | null;
  contextSource?: string | null;
  capturedAt?: string | null;
  recordId?: number | null;
}

export interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiError {
  message: string;
  errors?: Record<string, string[]>;
}
