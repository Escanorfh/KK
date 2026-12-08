import type { Prisma } from "@prisma/client";
import prisma from "../../config/prisma";
import { logAudit } from "../../utils/audit";
import { issueAttestation, verifyAttestation, attestationMatchesSnapshot } from "../../utils/attestation";
import { assertReadingNotDecreasing } from "../../utils/meterReading";
import { scopeOr } from "../../utils/scope";

const include = {
  equipment: {
    select: {
      id: true,
      code: true,
      name: true,
      trackingMode: true,
      trackingModeConfirmed: true,
      project: { select: { id: true, name: true } },
      sector: { select: { id: true, name: true } },
    },
  },
  workParts: { orderBy: { id: "asc" as const } },
  user: { select: { id: true, name: true } },
} satisfies Prisma.MaintenanceInclude;

function toDate(date: string) {
  return new Date(date + "T00:00:00.000Z");
}

function fail(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

type PartInput = { name: string; code?: string | null; qty?: number | null; notes?: string | null };
type SaveInput = {
  workOrderNo?: number | null;
  clientRequestId?: string | null;
  date: string;
  endDate?: string | null;
  equipmentId: number;
  workType?: "MAINTENANCE" | "REPAIR";
  orderType?: string | null;
  maintenanceType?: string | null;
  workshop?: string | null;
  description?: string | null;
  action?: string | null;
  meterReading?: number | null;
  kmMeter?: number | null;
  downtime?: number | null;
  status?: "NEW" | "IN_PROGRESS" | "DONE" | "WAITING_PARTS";
  notes?: string | null;
  parts?: PartInput[];
};

export async function ensureEquipment(equipmentId: number, db: any = prisma) {
  const equipment = await db.equipment.findUnique({
    where: { id: equipmentId },
    include: { project: { select: { code: true, name: true } }, sector: { select: { name: true } } },
  });
  if (!equipment) {
    fail("المعدة غير موجودة", 404);
  }
  return equipment;
}

async function assertReadingsAllowed(input: {
  equipmentId: number;
  trackingMode: "HOURS" | "KM" | "BOTH";
  date: string;
  meterReading?: number | null;
  kmMeter?: number | null;
  excludeMaintenanceId?: number;
  db?: any;
}) {
  const db = input.db ?? prisma;
  if (input.trackingMode === "HOURS" && input.kmMeter != null) {
    fail("وضع تتبع هذه المعدة بالساعات فقط — لا يمكن تسجيل الكيلومترات", 400);
  }
  if (input.trackingMode === "KM" && input.meterReading != null) {
    fail("وضع تتبع هذه المعدة بالكيلومترات فقط — لا يمكن تسجيل الساعات", 400);
  }
  if (input.trackingMode !== "KM") {
    await assertReadingNotDecreasing({
      equipmentId: input.equipmentId,
      date: input.date,
      kind: "hours",
      value: input.meterReading,
      exclude: input.excludeMaintenanceId
        ? { maintenanceId: input.excludeMaintenanceId }
        : undefined,
      db,
    });
  }
  if (input.trackingMode !== "HOURS") {
    await assertReadingNotDecreasing({
      equipmentId: input.equipmentId,
      date: input.date,
      kind: "km",
      value: input.kmMeter,
      exclude: input.excludeMaintenanceId
        ? { maintenanceId: input.excludeMaintenanceId }
        : undefined,
      db,
    });
  }
}

export async function nextWorkOrderNo(equipmentId: number, db: any = prisma): Promise<number | null> {
  const equipment = await db.equipment.findUnique({
    where: { id: equipmentId },
    select: { projectId: true, project: { select: { id: true, code: true } } },
  });
  if (!equipment?.project) return null;

  const digits = (equipment.project.code ?? "").replace(/\D/g, "");
  const base = Math.min((digits ? Number(digits) : equipment.project.id) * 1_000_000, 2_000_000_000);

  const last = await db.maintenance.aggregate({
    where: { equipment: { projectId: equipment.projectId } },
    _max: { workOrderNo: true },
  });

  return Math.max(base, last._max.workOrderNo ?? 0) + 1;
}

interface ContextSnapshot {
  projectId: number | null;
  projectCode: string | null;
  projectName: string | null;
  sectorId: number | null;
  sectorName: string | null;
  equipmentCode: string | null;
  equipmentName: string | null;
  contextSource: "SNAPSHOT" | "UNKNOWN";
}

async function captureContext(equipmentId: number, date: Date, equipment: { code: string; name: string }): Promise<ContextSnapshot> {
  const { resolveEquipmentAssignmentAtDate } = await import("../transfers/transfer.service.js");
  const eff = await resolveEquipmentAssignmentAtDate(equipmentId, date);
  let projectCode: string | null = null;
  let projectName: string | null = null;
  let sectorName: string | null = null;
  if (eff.projectId != null) {
    const p = await prisma.project.findUnique({ where: { id: eff.projectId }, select: { code: true, name: true } });
    projectCode = p?.code ?? null;
    projectName = p?.name ?? null;
  }
  if (eff.sectorId != null) {
    const s = await prisma.sector.findUnique({ where: { id: eff.sectorId }, select: { name: true } });
    sectorName = s?.name ?? null;
  }
  return {
    projectId: eff.projectId,
    projectCode,
    projectName,
    sectorId: eff.sectorId,
    sectorName,
    equipmentCode: equipment.code,
    equipmentName: equipment.name,
    contextSource: eff.projectId != null || eff.sectorId != null ? "SNAPSHOT" : "UNKNOWN",
  };
}

function dataFields(input: SaveInput, context?: ContextSnapshot) {
  return {
    workOrderNo: input.workOrderNo ?? null,
    date: toDate(input.date),
    endDate: input.endDate ? toDate(input.endDate) : null,
    equipmentId: input.equipmentId,
    workType: input.workType ?? "MAINTENANCE",
    orderType: input.orderType ?? null,
    maintenanceType: input.maintenanceType ?? null,
    workshop: input.workshop ?? null,
    description: input.description ?? null,
    action: input.action ?? null,
    meterReading: input.meterReading ?? null,
    kmMeter: input.kmMeter ?? null,
    downtime: input.downtime ?? null,
    status: input.status ?? "NEW",
    notes: input.notes ?? null,
    ...(context
      ? {
          projectId: context.projectId,
          sectorId: context.sectorId,
          contextSource: context.contextSource,
          projectCode: context.projectCode,
          projectName: context.projectName,
          sectorName: context.sectorName,
          equipmentCode: context.equipmentCode,
          equipmentName: context.equipmentName,
          clientRequestId: input.clientRequestId ?? null,
        }
      : { clientRequestId: input.clientRequestId ?? null }),
  };
}

export async function create(input: SaveInput, userId: number, scope?: number[] | null) {
  if (input.clientRequestId) {
    const existing = await prisma.maintenance.findUnique({
      where: { clientRequestId: input.clientRequestId } as any,
    });
    if (existing) {
      // Re-fetch with include to match normal return shape.
      const full = await prisma.maintenance.findUnique({ where: { id: existing.id }, include });
      return { record: full ?? existing, updated: true, duplicate: true };
    }
  }

  const equipment = await ensureEquipment(input.equipmentId);
  if (scope && (equipment.projectId == null || !scope.includes(equipment.projectId))) {
    fail("المعدة غير مصرح بها", 404);
  }
  await assertReadingsAllowed({
    equipmentId: input.equipmentId,
    trackingMode: equipment.trackingMode,
    date: input.date,
    meterReading: input.meterReading,
    kmMeter: input.kmMeter,
  });

  const workOrderNo = input.workOrderNo ?? (await nextWorkOrderNo(input.equipmentId));
  const provided = (input as {
    context?: {
      projectId?: number | null;
      projectCode?: string | null;
      projectName?: string | null;
      sectorId?: number | null;
      sectorName?: string | null;
      equipmentCode?: string | null;
      equipmentName?: string | null;
      contextSource?: string | null;
      capturedOffline?: boolean;
    };
  }).context;
  const isOffline = provided?.capturedOffline === true;
  let offlineTrusted = false;
  if (isOffline && provided) {
    const v = verifyAttestation((provided as { attestation?: string }).attestation);
    if (v.valid && v.claims && attestationMatchesSnapshot(v.claims, provided, input.equipmentId)) {
      offlineTrusted = true;
    }
  }
  const context: ContextSnapshot = isOffline
    ? offlineTrusted && provided
      ? {
          projectId: provided.projectId ?? null,
          projectCode: provided.projectCode ?? null,
          projectName: provided.projectName ?? null,
          sectorId: provided.sectorId ?? null,
          sectorName: provided.sectorName ?? null,
          equipmentCode: provided.equipmentCode ?? null,
          equipmentName: provided.equipmentName ?? null,
          contextSource:
            (provided.contextSource as "SNAPSHOT" | "UNKNOWN" | undefined) ??
            (provided.projectId != null || provided.sectorId != null ? "SNAPSHOT" : "UNKNOWN"),
        }
      : {
          projectId: null,
          projectCode: null,
          projectName: null,
          sectorId: null,
          sectorName: null,
          equipmentCode: equipment.code,
          equipmentName: equipment.name,
          contextSource: "UNKNOWN",
        }
    : await captureContext(input.equipmentId, new Date(input.date), equipment);

  try {
    const record = await prisma.maintenance.create({
      data: {
        ...dataFields(input, context),
        workOrderNo,
        userId,
        workParts: {
          create: (input.parts ?? [])
            .filter((p) => p.name)
            .map((p) => ({
              name: p.name,
              code: p.code ?? null,
              qty: p.qty ?? null,
              notes: p.notes ?? null,
            })),
        },
      },
      include,
    });

    await logAudit(userId, "Maintenance", record.id, "CREATE", {
      equipmentId: input.equipmentId,
      date: input.date,
    });
    return { record, updated: false };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "P2002" && input.clientRequestId) {
      const existing = await prisma.maintenance.findUnique({
        where: { clientRequestId: input.clientRequestId } as any,
        include,
      });
      if (existing) {
        return { record: existing, updated: true, duplicate: true };
      }
    }
    throw err;
  }
}

export async function equipmentContext(equipmentId: number) {
  const equipment = await prisma.equipment.findUnique({
    where: { id: equipmentId },
    include: { project: { select: { code: true, name: true } }, sector: { select: { name: true } } },
  });
  if (!equipment) return { contextSource: "UNKNOWN" as const };
  let projectSectorId: number | null = null;
  if (equipment.projectId != null && equipment.sectorId != null) {
    const link = await prisma.projectSector.findFirst({
      where: { projectId: equipment.projectId, sectorId: equipment.sectorId, active: true },
      select: { id: true },
    });
    projectSectorId = link?.id ?? null;
  }
  const attestation = issueAttestation({
    equipmentId: equipment.id,
    equipmentCode: equipment.code,
    projectId: equipment.projectId ?? null,
    projectCode: equipment.project?.code ?? null,
    projectName: equipment.project?.name ?? null,
    sectorId: equipment.sectorId ?? null,
    sectorName: equipment.sector?.name ?? null,
    projectSectorId,
  });
  return {
    projectId: equipment.projectId ?? null,
    projectCode: equipment.project?.code ?? null,
    projectName: equipment.project?.name ?? null,
    sectorId: equipment.sectorId ?? null,
    sectorName: equipment.sector?.name ?? null,
    equipmentCode: equipment.code,
    equipmentName: equipment.name,
    contextSource:
      equipment.projectId != null || equipment.sectorId != null ? ("SNAPSHOT" as const) : ("UNKNOWN" as const),
    capturedAt: new Date().toISOString(),
    attestation,
  };
}

export async function createApproved(
  input: SaveInput,
  userId: number,
  context?: {
    projectId?: number | null;
    projectCode?: string | null;
    projectName?: string | null;
    sectorId?: number | null;
    sectorName?: string | null;
    equipmentCode?: string | null;
    equipmentName?: string | null;
    contextSource?: string | null;
  },
  db: any = prisma,
) {
  const normalized: SaveInput = {
    ...input,
    equipmentId: Number(input.equipmentId),
    meterReading: input.meterReading != null && (input.meterReading as unknown) !== "" ? Number(input.meterReading) : null,
    kmMeter: input.kmMeter != null && (input.kmMeter as unknown) !== "" ? Number(input.kmMeter) : null,
    downtime: input.downtime != null && (input.downtime as unknown) !== "" ? Number(input.downtime) : null,
    workOrderNo: input.workOrderNo != null && (input.workOrderNo as unknown) !== "" ? Number(input.workOrderNo) : null,
    clientRequestId: input.clientRequestId,
    parts: (input.parts ?? []).map((p) => ({ ...p, qty: p.qty != null && (p.qty as unknown) !== "" ? Number(p.qty) : null })),
  };
  const equipment = await ensureEquipment(normalized.equipmentId, db);
  await assertReadingsAllowed({
    equipmentId: normalized.equipmentId,
    trackingMode: equipment.trackingMode,
    date: normalized.date,
    meterReading: normalized.meterReading,
    kmMeter: normalized.kmMeter,
    db,
  });

  if (!normalized.date) fail("التاريخ مطلوب", 400);
  const workOrderNo = normalized.workOrderNo ?? (await nextWorkOrderNo(normalized.equipmentId, db));
  let effProjectId = context?.projectId ?? null;
  let effSectorId = context?.sectorId ?? null;
  if (effProjectId == null && effSectorId == null && (context?.contextSource ?? "UNKNOWN") === "UNKNOWN") {
    const { resolveEquipmentAssignmentAtDate } = await import("../transfers/transfer.service.js");
    const eff = await resolveEquipmentAssignmentAtDate(normalized.equipmentId, new Date(normalized.date), db);
    effProjectId = eff.projectId;
    effSectorId = eff.sectorId;
  }
  const effProject =
    effProjectId == null
      ? null
      : effProjectId === equipment.projectId
        ? equipment.project
        : await db.project.findUnique({ where: { id: effProjectId }, select: { code: true, name: true } });
  const effSector =
    effSectorId == null
      ? null
      : effSectorId === equipment.sectorId
        ? equipment.sector
        : await db.sector.findUnique({ where: { id: effSectorId }, select: { name: true } });

  const ctx: ContextSnapshot = {
    projectId: effProjectId,
    projectCode: context?.projectCode ?? effProject?.code ?? null,
    projectName: context?.projectName ?? effProject?.name ?? null,
    sectorId: effSectorId,
    sectorName: context?.sectorName ?? effSector?.name ?? null,
    equipmentCode: context?.equipmentCode ?? equipment.code,
    equipmentName: context?.equipmentName ?? equipment.name,
    contextSource:
      (context?.contextSource as "SNAPSHOT" | "UNKNOWN" | undefined) ??
      (effProjectId != null || effSectorId != null ? "SNAPSHOT" : "UNKNOWN"),
  };

  const record = await db.maintenance.create({
    data: {
      ...dataFields(normalized, ctx),
      workOrderNo,
      userId,
      workParts: {
        create: (normalized.parts ?? [])
          .filter((p) => p.name)
          .map((p) => ({
            name: p.name,
            code: p.code ?? null,
            qty: p.qty ?? null,
            notes: p.notes ?? null,
          })),
      },
    },
    include,
  });

  await logAudit(userId, "Maintenance", record.id, "CREATE", {
    equipmentId: normalized.equipmentId,
    date: normalized.date,
    reason: "review approved",
  }, db);
  return { record, updated: false };
}

export async function update(id: number, input: SaveInput, userId: number, scope?: number[] | null) {
  const existing = await prisma.maintenance.findUnique({ where: { id } });
  if (!existing) {
    fail("أمر الشغل غير موجود", 404);
  }
  const equipment =
    input.equipmentId !== undefined
      ? await ensureEquipment(input.equipmentId)
      : await ensureEquipment(existing.equipmentId);
  if (scope && (equipment.projectId == null || !scope.includes(equipment.projectId))) {
    fail("أمر الشغل غير مصرح به", 404);
  }

  if (input.meterReading !== undefined || input.kmMeter !== undefined) {
    await assertReadingsAllowed({
      equipmentId: equipment.id,
      trackingMode: equipment.trackingMode,
      date: input.date ?? existing.date.toISOString().slice(0, 10),
      meterReading: input.meterReading,
      kmMeter: input.kmMeter,
      excludeMaintenanceId: id,
    });
  }

  const record = await prisma.maintenance.update({
    where: { id },
    data: {
      ...(input.workOrderNo !== undefined ? { workOrderNo: input.workOrderNo } : {}),
      ...(input.date !== undefined ? { date: toDate(input.date) } : {}),
      ...(input.endDate !== undefined
        ? { endDate: input.endDate ? toDate(input.endDate) : null }
        : {}),
      ...(input.equipmentId !== undefined ? { equipmentId: input.equipmentId } : {}),
      ...(input.workType !== undefined ? { workType: input.workType } : {}),
      ...(input.orderType !== undefined ? { orderType: input.orderType } : {}),
      ...(input.maintenanceType !== undefined ? { maintenanceType: input.maintenanceType } : {}),
      ...(input.workshop !== undefined ? { workshop: input.workshop } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.action !== undefined ? { action: input.action } : {}),
      ...(input.meterReading !== undefined ? { meterReading: input.meterReading } : {}),
      ...(input.kmMeter !== undefined ? { kmMeter: input.kmMeter } : {}),
      ...(input.downtime !== undefined ? { downtime: input.downtime } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.parts !== undefined
        ? {
            workParts: {
              deleteMany: {},
              create: input.parts
                .filter((p) => p.name)
                .map((p) => ({
                  name: p.name,
                  code: p.code ?? null,
                  qty: p.qty ?? null,
                  notes: p.notes ?? null,
                })),
            },
          }
        : {}),
    },
    include,
  });

  await logAudit(userId, "Maintenance", id, "UPDATE", { date: input.date });
  return { record, updated: true };
}

interface ListParams {
  q?: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  endDateFrom?: string;
  endDateTo?: string;
  equipmentId?: number;
  projectId?: number;
  sectorId?: number;
  code?: string;
  name?: string;
  orderType?: string;
  maintenanceType?: string;
  workshop?: string;
  description?: string;
  notes?: string;
  user?: string;
  part?: string;
  workOrderNo?: number;
  meterFrom?: number;
  meterTo?: number;
  status?: "NEW" | "IN_PROGRESS" | "DONE" | "WAITING_PARTS";
  workType?: "MAINTENANCE" | "REPAIR";
  scope?: number[] | null;
  actorRole?: string;
  actorId?: number;
  page: number;
  pageSize: number;
}

type FilterParams = Omit<ListParams, "page" | "pageSize">;

function buildWhere({
  q,
  date,
  dateFrom,
  dateTo,
  endDateFrom,
  endDateTo,
  equipmentId,
  projectId,
  sectorId,
  code,
  name,
  orderType,
  maintenanceType,
  workshop,
  description,
  notes,
  user,
  part,
  workOrderNo,
  meterFrom,
  meterTo,
  status,
  workType,
  scope,
  actorRole,
  actorId,
}: FilterParams): Prisma.MaintenanceWhereInput {
  const and: Prisma.MaintenanceWhereInput[] = [];

  // Visibility Logic: GPS data is only visible to ROOT and the GPS user themselves.
  if (actorRole !== "ROOT") {
    if (actorRole === "GPS" && actorId != null) {
      // GPS sees only their own data
      and.push({ userId: actorId });
    } else {
      // Others see everything EXCEPT data written by ANY GPS user
      and.push({
        OR: [
          { userId: null },
          { user: { role: { not: "GPS" } } }
        ]
      });
    }
  }

  if (date) and.push({ date: toDate(date) });
  if (dateFrom || dateTo) {
    and.push({
      date: {
        ...(dateFrom ? { gte: toDate(dateFrom) } : {}),
        ...(dateTo ? { lte: toDate(dateTo) } : {}),
      },
    });
  }
  if (endDateFrom || endDateTo) {
    and.push({
      endDate: {
        ...(endDateFrom ? { gte: toDate(endDateFrom) } : {}),
        ...(endDateTo ? { lte: toDate(endDateTo) } : {}),
      },
    });
  }
  if (equipmentId) and.push({ equipmentId });
  if (projectId) and.push({ projectId });
  if (sectorId) and.push({ sectorId });
  if (code) and.push({ equipment: { code: { contains: code, mode: "insensitive" } } });
  if (name) and.push({ equipment: { name: { contains: name, mode: "insensitive" } } });
  if (orderType) and.push({ orderType: { contains: orderType, mode: "insensitive" } });
  if (maintenanceType) and.push({ maintenanceType: { contains: maintenanceType, mode: "insensitive" } });
  if (workshop) and.push({ workshop: { contains: workshop, mode: "insensitive" } });
  if (description) and.push({ description: { contains: description, mode: "insensitive" } });
  if (notes) and.push({ notes: { contains: notes, mode: "insensitive" } });
  if (user) and.push({ user: { name: { contains: user, mode: "insensitive" } } });
  if (part) and.push({ workParts: { some: { name: { contains: part, mode: "insensitive" } } } });
  if (workOrderNo !== undefined) and.push({ workOrderNo });
  if (meterFrom !== undefined || meterTo !== undefined) {
    and.push({
      meterReading: {
        ...(meterFrom !== undefined ? { gte: meterFrom } : {}),
        ...(meterTo !== undefined ? { lte: meterTo } : {}),
      },
    });
  }
  if (status) and.push({ status });
  if (workType) and.push({ workType });
  if (q) {
    and.push({
      OR: [
        { equipment: { code: { contains: q, mode: "insensitive" } } },
        { equipment: { name: { contains: q, mode: "insensitive" } } },
        { description: { contains: q, mode: "insensitive" } },
        { maintenanceType: { contains: q, mode: "insensitive" } },
      ],
    });
  }
  const own = scopeOr(scope);
  if (own) and.push({ equipment: { OR: own } });

  return and.length ? { AND: and } : {};
}

export async function list(params: ListParams) {
  const where = buildWhere(params);
  const [data, total] = await Promise.all([
    prisma.maintenance.findMany({
      where,
      include,
      orderBy: [{ date: "desc" }, { id: "desc" }],
      skip: (params.page - 1) * params.pageSize,
      take: params.pageSize,
    }),
    prisma.maintenance.count({ where }),
  ]);
  return { data, total, page: params.page, pageSize: params.pageSize };
}

export async function listAll(params: Omit<ListParams, "page" | "pageSize">) {
  const where = buildWhere(params);
  const [data, total] = await Promise.all([
    prisma.maintenance.findMany({ where, include, orderBy: [{ date: "desc" }, { id: "desc" }] }),
    prisma.maintenance.count({ where }),
  ]);
  return { data, total };
}

export async function remove(id: number, userId: number, scope?: number[] | null) {
  const existing = await prisma.maintenance.findUnique({ where: { id } });
  if (!existing) {
    fail("أمر الشغل غير موجود", 404);
  }
  if (scope) {
    const eq = await prisma.equipment.findUnique({ where: { id: existing.equipmentId }, select: { projectId: true } });
    if (eq && (eq.projectId == null || !scope.includes(eq.projectId))) {
      fail("أمر الشغل غير مصرح به", 404);
    }
  }
  await prisma.maintenance.delete({ where: { id } });
  await logAudit(userId, "Maintenance", id, "DELETE", { date: existing.date });
  return { message: "تم حذف أمر الشغل" };
}

const CSV_HEADERS = [
  "م",
  "التاريخ",
  "داخلي",
  "المشروع",
  "كود المعدة",
  "المعدات",
  "عداد الساعات",
  "عداد الكيلومتر",
  "الورشة",
  "تاريخ الخروج",
  "نوع الصيانة",
  "الوصف",
  "الاجراء",
  "الحالة",
  "الصيانة",
  "المتابعة",
  "السائق",
  "م",
  "الصنف",
  "",
  "",
  "الكود",
  "الــــكمــــيــــــة",
  "",
  "",
  "ملاحـــظــــــــــــــات",
  "",
  "",
  "",
];

const STATUS_AR: Record<string, string> = {
  NEW: "جديد",
  IN_PROGRESS: "جاري صيانة",
  DONE: "تم الصيانة",
  WAITING_PARTS: "متوقف الصيانة",
};

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function exportRows(params: FilterParams) {
  const rows = await prisma.maintenance.findMany({
    where: buildWhere(params),
    include,
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });

  const lines = [CSV_HEADERS.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.workOrderNo ?? r.id,                                    // 0 م
        r.date.toISOString().slice(0, 10),                          // 1 الت日期
        r.orderType ?? "",                                         // 2 داخلي
        r.projectName ?? r.projectCode ?? "غير محدد",               // 3 المشروع
        r.equipment.code,                                          // 4 كود المعدة
        r.equipment.name,                                          // 5 المعدات
        r.meterReading ?? "",                                      // 6 عداد الساعات
        r.kmMeter ?? "",                                           // 7 عداد الكيلومتر
        r.workshop ?? "",                                          // 8 الورشة
        r.endDate ? r.endDate.toISOString().slice(0, 10) : "",      // 9 تاريخ الخروج
        r.maintenanceType ?? "",                                   // 10 نوع الصيانة
        r.description ?? "",                                       // 11 الوصف
        r.action ?? "",                                            // 12 الاجراء
        r.status ? STATUS_AR[r.status] : "",                        // 13 الحالة
        "",                                                        // 14 الصيانة
        "",                                                        // 15 المتابعة
        "",                                                        // 16 السائق
        r.workOrderNo ?? r.id,                                    // 17 م
        (r.workParts ?? []).map((p) => p.name).join("، "),         // 18 الصنف
        "",                                                        // 19 gap
        "",                                                        // 20 gap
        (r.workParts ?? []).map((p) => p.code ?? "").join("، "),   // 21 الكود
        (r.workParts ?? []).map((p) => (p.qty != null ? p.qty : "")).join("، "), // 22 الــــكمــــيــــــة
        "",                                                        // 23 gap
        "",                                                        // 24 gap
        (r.workParts ?? []).map((p) => p.notes ?? "").join("، ") || (r.notes ?? ""), // 25 ملاحـــظــــــــــــــات
        "",                                                        // 26 gap
        "",                                                        // 27 gap
        "",                                                        // 28 gap
      ]
        .map(csvCell)
        .join(",")
    );
  }

  return "\uFEFF" + lines.join("\r\n");
}
