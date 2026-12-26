import type { Prisma } from "@prisma/client";
import prisma from "../../config/prisma";
import { logAudit } from "../../utils/audit";
import { issueAttestation, verifyAttestation, attestationMatchesSnapshot } from "../../utils/attestation";
import { assertReadingNotDecreasing } from "../../utils/meterReading";
import { scopeOr } from "../../utils/scope";
import { DAILYLOG_CSV_HEADERS, buildDailyLogExportRow } from "./dailylogExport";

const include = {
  equipment: {
    select: {
      id: true,
      code: true,
      name: true,
      serialNumber: true,
      trackingMode: true,
      project: { select: { id: true, name: true } },
      sector: { select: { id: true, name: true } },
    },
  },
  user: { select: { id: true, name: true } },
} satisfies Prisma.DailyLogInclude;

function toDate(date: string) {
  return new Date(date + "T00:00:00.000Z");
}

interface SaveInput {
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

const dataFields = (input: SaveInput, context?: ContextSnapshot) => ({
  date: toDate(input.date),
  equipmentId: input.equipmentId,
  endMeter: input.endMeter ?? null,
  operatingHours: input.operatingHours ?? null,
  diesel: input.diesel ?? null,
  productivityType: input.productivityType ?? null,
  productivityCount: input.productivityCount ?? null,
  condition: input.condition ?? null,
  conditionNote: input.conditionNote ?? null,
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
      }
    : {}),
});

export async function ensureEquipment(equipmentId: number, db: any = prisma) {
  const equipment = await db.equipment.findUnique({
    where: { id: equipmentId },
    include: { project: { select: { code: true, name: true } }, sector: { select: { name: true } } },
  });
  if (!equipment) {
    throw Object.assign(new Error("المعدة غير موجودة"), { status: 404 });
  }
  return equipment;
}

function assertHoursAllowed(
  equipment: { trackingMode: "HOURS" | "KM" | "BOTH" },
  input: Pick<SaveInput, "endMeter" | "operatingHours">
) {
  if (
    equipment.trackingMode === "KM" &&
    (input.endMeter != null || input.operatingHours != null)
  ) {
    throw Object.assign(
      new Error("وضع تتبع هذه المعدة بالكيلومترات فقط — لا يمكن تسجيل عدادات الساعات"),
      { status: 400 }
    );
  }
}

async function assertMeterNotBelowBaseline(
  equipmentId: number,
  date: Date,
  endMeter: number | null,
  excludeId?: number,
  db: any = prisma
) {
  await assertReadingNotDecreasing({
    equipmentId,
    date: date.toISOString().slice(0, 10),
    kind: "hours",
    value: endMeter,
    exclude: excludeId ? { dailyLogId: excludeId } : undefined,
    db,
  });
}

const DAY_MS = 86_400_000;

function isoDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

/**
 * اليوم لازم يمسق آخر يوم مسجّل للمعدة — من غيره السجلات بتتخطى أيام والعداد بيضل قديم.
 * أول سجل للمعدة بيتقبل في أي تاريخ لأنه مفيش يوم ناقص قبله.
 */
async function assertNoMissingDay(equipmentId: number, date: Date, excludeId?: number, db: any = prisma) {
  const last = await db.dailyLog.findFirst({
    where: { equipmentId, date: { lt: date }, ...(excludeId != null ? { NOT: { id: excludeId } } : {}) },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  if (!last) return;
  if (last.date.getTime() === date.getTime() - DAY_MS) return;

  const missing: string[] = [];
  for (let t = last.date.getTime() + DAY_MS; t < date.getTime() && missing.length < 3; t += DAY_MS) {
    missing.push(isoDay(new Date(t)));
  }
  const gapDays = Math.round((date.getTime() - last.date.getTime()) / DAY_MS) - 1;
  throw Object.assign(
    new Error(
      `لا يمكن تسجيل ${isoDay(date)}: آخر يوم مسجّل لهذه المعدة هو ${isoDay(last.date)} — ` +
        `سجّل أولاً ${missing.join("، ")}${gapDays > missing.length ? " …" : ""}`
    ),
    { status: 400 }
  );
}

/**
 * ترحيل المعدة للأيام الناقصة: لو معدتها ماتسجلش عليها أي تغيير في بياناتها
 * لأيام بين آخر سجل واليوم الجديد، تُنشأ سجلات ترحيل بنفس الصلاحية ونهاية العداد
 * (بدون ساعات/ديزل/إنتاجية) عشان المعدة تفضل مستمرة لليوم التالي وتسمح بالحفظ بدون فجوة.
 */
export async function carryForwardMissingDays(
  equipmentId: number,
  date: Date,
  userId: number,
  db: any = prisma
): Promise<number> {
  const last = await db.dailyLog.findFirst({
    where: { equipmentId, date: { lt: date } },
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });
  if (!last) return 0;
  const diffDays = Math.round((date.getTime() - last.date.getTime()) / DAY_MS);
  if (diffDays <= 1) return 0;

  const rows: Record<string, unknown>[] = [];
  for (let t = last.date.getTime() + DAY_MS; t < date.getTime(); t += DAY_MS) {
    rows.push({
      date: new Date(t),
      equipmentId,
      endMeter: last.endMeter,
      condition: last.condition,
      conditionNote: last.conditionNote,
      projectId: last.projectId,
      sectorId: last.sectorId,
      contextSource: last.contextSource,
      projectCode: last.projectCode,
      projectName: last.projectName,
      sectorName: last.sectorName,
      equipmentCode: last.equipmentCode,
      equipmentName: last.equipmentName,
      userId,
    });
  }
  if (!rows.length) return 0;
  await db.dailyLog.createMany({ data: rows, skipDuplicates: true });
  return rows.length;
}

export async function save(input: SaveInput, userId: number, scope?: number[] | null) {
  const equipment = await ensureEquipment(input.equipmentId);
  if (scope && (equipment.projectId == null || !scope.includes(equipment.projectId))) {
    throw Object.assign(new Error("المعدة غير مصرح بها"), { status: 404 });
  }
  assertHoursAllowed(equipment, input);
  const date = toDate(input.date);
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

  // إرسال online: نلتقط السياق من الخادم (لا نثق بسياق العميل).
  // إرسال offline مؤجّل: نحفظ اللقطة الأصلية.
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
    : await captureContext(input.equipmentId, date, equipment);

  if (!input.id && equipment.trackingMode !== "KM") {
    await assertMeterNotBelowBaseline(input.equipmentId, date, input.endMeter ?? null);
  }

  if (input.id) {
    return update(input.id, input, userId, scope);
  }

  const sameDay = await prisma.dailyLog.findUnique({
    where: { date_equipmentId: { date, equipmentId: input.equipmentId } },
  });

  if (sameDay) {
    throw Object.assign(
      new Error(
        `يوجد بالفعل سجل لهذه المعدة بتاريخ ${isoDay(date)} (رقم السجل #${sameDay.id}) — لتعديله استخدم «تعديل» على السجل نفسه بدل حفظ جديد`
      ),
      { status: 409, code: "DAILYLOG_ALREADY_EXISTS", existingId: sameDay.id }
    );
  }

  await carryForwardMissingDays(input.equipmentId, date, userId);
  await assertNoMissingDay(input.equipmentId, date);

  const record = await prisma.dailyLog.create({
    data: { ...dataFields(input, context), userId },
    include,
  });
  await logAudit(userId, "DailyLog", record.id, "CREATE", { date: input.date });
  return { record, updated: false };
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
    endMeter: input.endMeter != null && (input.endMeter as unknown) !== "" ? Number(input.endMeter) : null,
    operatingHours: input.operatingHours != null && (input.operatingHours as unknown) !== "" ? Number(input.operatingHours) : null,
    diesel: input.diesel != null && (input.diesel as unknown) !== "" ? Number(input.diesel) : null,
    productivityCount: input.productivityCount != null && (input.productivityCount as unknown) !== "" ? Number(input.productivityCount) : null,
  };
  const equipment = await ensureEquipment(normalized.equipmentId, db);
  assertHoursAllowed(equipment, normalized);
  if (!normalized.date) throw Object.assign(new Error("التاريخ مطلوب"), { status: 400 });
  const date = toDate(normalized.date);

  if (equipment.trackingMode !== "KM") {
    await assertMeterNotBelowBaseline(normalized.equipmentId, date, normalized.endMeter ?? null, undefined, db);
  }

  let effProjectId = context?.projectId ?? null;
  let effSectorId = context?.sectorId ?? null;
  if (effProjectId == null && effSectorId == null && (context?.contextSource ?? "UNKNOWN") === "UNKNOWN") {
    const { resolveEquipmentAssignmentAtDate } = await import("../transfers/transfer.service.js");
    const eff = await resolveEquipmentAssignmentAtDate(normalized.equipmentId, date, db);
    effProjectId = eff.projectId;
    effSectorId = eff.sectorId;
  }
  // نستفيد من العلاقات اللي اتجابت مع المعدة بدل استعلامين إضافيين لكل سجل.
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

  const sameDay = await db.dailyLog.findUnique({
    where: { date_equipmentId: { date, equipmentId: normalized.equipmentId } },
  });

  if (sameDay) {
    throw Object.assign(
      new Error(
        `اعتماد المراجعة: يوجد بالفعل سجل لهذه المعدة بتاريخ ${isoDay(date)} (رقم السجل #${sameDay.id}) — لا يمكن اعتماد سجل مكرر؛ راجع السجل القائم أو ارفض طلب المراجعة`
      ),
      { status: 409, code: "DAILYLOG_ALREADY_EXISTS", existingId: sameDay.id }
    );
  }

  const record = await db.dailyLog.create({
    data: { ...dataFields(normalized, ctx), userId },
    include,
  });
  await logAudit(userId, "DailyLog", record.id, "CREATE", { date: normalized.date, reason: "review approved" }, db);
  return { record, updated: false };
}

export async function update(id: number, input: Partial<SaveInput>, userId: number, scope?: number[] | null) {
  const existing = await prisma.dailyLog.findUnique({ where: { id } });
  if (!existing) {
    throw Object.assign(new Error("السجل غير موجود"), { status: 404 });
  }

  if (scope) {
    const existingEq = await prisma.equipment.findUnique({ where: { id: existing.equipmentId }, select: { projectId: true } });
    if (existingEq && (existingEq.projectId == null || !scope.includes(existingEq.projectId))) {
      throw Object.assign(new Error("السجل غير مصرح به"), { status: 404 });
    }
  }

  const equipmentId = input.equipmentId ?? existing.equipmentId;
  const equipment = await ensureEquipment(equipmentId);
  if (scope && (equipment.projectId == null || !scope.includes(equipment.projectId))) {
    throw Object.assign(new Error("المعدة غير مصرح بها"), { status: 404 });
  }
  assertHoursAllowed(equipment, input);

  const date = input.date ? toDate(input.date) : existing.date;

  // فقط نتحقق من التعارض إذا تغير التاريخ أو المعدة؛ السجل الحالي لا يُحسب تعارضاً مع نفسه
  const existingDateStr = existing.date ? existing.date.toISOString().slice(0, 10) : null;
  const dateChanged = input.date !== undefined && input.date !== existingDateStr;
  const equipmentChanged = input.equipmentId !== undefined && input.equipmentId !== existing.equipmentId;

  if (dateChanged || equipmentChanged) {
    const conflict = await prisma.dailyLog.findFirst({
      where: { date, equipmentId, NOT: { id } },
    });
    if (conflict) {
      throw Object.assign(new Error("يوجد سجل آخر لنفس المعدة في نفس التاريخ"), { status: 409 });
    }
    // EFMS-006: تحريك التاريخ/المعدة يخضع لنفس قاعدة تسلسل الأيام عند الإنشاء
    // (السجل نفسه مستثنى من الاستعلام حتى لا يحسب نفسه يوماً سابقاً).
    if (dateChanged) await carryForwardMissingDays(equipmentId, date, userId);
    await assertNoMissingDay(equipmentId, date, id);
  }

  if (equipment.trackingMode !== "KM") {
    const effectiveEnd = input.endMeter !== undefined ? input.endMeter : existing.endMeter;
    await assertMeterNotBelowBaseline(equipmentId, date, effectiveEnd, id);
  }

  // EFMS-007 (قرار معتمد — الخيار A): عند تغيير المعدة فقط تُجدَّد اللقطة من
  // إسناد المعدة الجديدة الفعّال في تاريخ السجل (resolveEquipmentAssignmentAtDate)،
  // لا من مشروعها الحالي. بدون تغيير معدة تبقى اللقطة التاريخية كما هي.
  let snapshotPatch: Record<string, unknown> = {};
  if (equipmentChanged) {
    const ctx = await captureContext(equipmentId, date, equipment);
    snapshotPatch = {
      projectId: ctx.projectId,
      sectorId: ctx.sectorId,
      contextSource: ctx.contextSource,
      projectCode: ctx.projectCode,
      projectName: ctx.projectName,
      sectorName: ctx.sectorName,
      equipmentCode: ctx.equipmentCode,
      equipmentName: ctx.equipmentName,
    };
  }

  const merge = <T>(newValue: T | null | undefined, oldValue: T): T =>
    newValue !== undefined ? (newValue as T) : oldValue;

  const record = await prisma.dailyLog.update({
    where: { id },
    data: {
      date,
      equipmentId,
      endMeter: merge(input.endMeter, existing.endMeter),
      operatingHours: merge(input.operatingHours, existing.operatingHours),
      diesel: merge(input.diesel, existing.diesel),
      productivityType: merge(input.productivityType, existing.productivityType),
      productivityCount: merge(input.productivityCount, existing.productivityCount),
      condition: merge(input.condition, existing.condition),
      conditionNote: merge(input.conditionNote, existing.conditionNote),
      notes: merge(input.notes, existing.notes),
      ...snapshotPatch,
    },
    include,
  });
  await logAudit(userId, "DailyLog", id, "UPDATE", input);
  return { record, updated: true };
}

interface ListParams {
  q?: string;
  code?: string;
  name?: string;
  sector?: string;
  projectName?: string;
  productivityType?: string;
  productivityCountFrom?: number;
  productivityCountTo?: number;
  notes?: string;
  user?: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  /** الرقم التسلسلي للمعدة (فلتر عمود الرقم التسلسلي في عرض السجلات اليومية). */
  serial?: number;
  equipmentId?: number;
  projectId?: number;
  sectorId?: number;
  condition?: "GOOD" | "BROKEN" | "STOPPED";
  meterEndFrom?: number;
  meterEndTo?: number;
  hoursFrom?: number;
  hoursTo?: number;
  dieselFrom?: number;
  dieselTo?: number;
  scope?: number[] | null;
  page: number;
  pageSize: number;
}

function buildWhere({
  q,
  code,
  name,
  sector,
  projectName,
  productivityType,
  productivityCountFrom,
  productivityCountTo,
  notes,
  user,
  date,
  dateFrom,
  dateTo,
  serial,
  equipmentId,
  projectId,
  sectorId,
  condition,
  meterEndFrom,
  meterEndTo,
  hoursFrom,
  hoursTo,
  dieselFrom,
  dieselTo,
  scope,
}: Omit<ListParams, "page" | "pageSize">): Prisma.DailyLogWhereInput {
  const and: Prisma.DailyLogWhereInput[] = [];

  if (date) and.push({ date: toDate(date) });
  if (dateFrom || dateTo) {
    and.push({
      date: {
        ...(dateFrom ? { gte: toDate(dateFrom) } : {}),
        ...(dateTo ? { lte: toDate(dateTo) } : {}),
      },
    });
  }
  if (equipmentId) and.push({ equipmentId });
  if (serial != null) and.push({ equipment: { serialNumber: serial } });
  if (projectId) and.push({ projectId });
  if (sectorId) and.push({ sectorId });
  if (condition) and.push({ condition });
  if (code) and.push({ equipment: { code: { contains: code, mode: "insensitive" } } });
  if (name) and.push({ equipment: { name: { contains: name, mode: "insensitive" } } });
  if (sector) and.push({ sectorName: { contains: sector, mode: "insensitive" } });
  if (projectName) {
    and.push({
      OR: [
        { projectName: { contains: projectName, mode: "insensitive" } },
        { projectCode: { contains: projectName, mode: "insensitive" } },
      ],
    });
  }
  if (user) and.push({ user: { name: { contains: user, mode: "insensitive" } } });
  if (productivityType)
    and.push({ productivityType: { contains: productivityType, mode: "insensitive" } });
  if (productivityCountFrom != null || productivityCountTo != null) {
    and.push({
      productivityCount: {
        ...(productivityCountFrom != null ? { gte: productivityCountFrom } : {}),
        ...(productivityCountTo != null ? { lte: productivityCountTo } : {}),
      },
    });
  }
  if (notes) and.push({ notes: { contains: notes, mode: "insensitive" } });
  if (meterEndFrom != null || meterEndTo != null) {
    and.push({
      endMeter: {
        ...(meterEndFrom != null ? { gte: meterEndFrom } : {}),
        ...(meterEndTo != null ? { lte: meterEndTo } : {}),
      },
    });
  }
  if (hoursFrom != null || hoursTo != null) {
    and.push({
      operatingHours: {
        ...(hoursFrom != null ? { gte: hoursFrom } : {}),
        ...(hoursTo != null ? { lte: hoursTo } : {}),
      },
    });
  }
  if (dieselFrom != null || dieselTo != null) {
    and.push({
      diesel: {
        ...(dieselFrom != null ? { gte: dieselFrom } : {}),
        ...(dieselTo != null ? { lte: dieselTo } : {}),
      },
    });
  }
  if (q) {
    and.push({
      OR: [
        { equipment: { code: { contains: q, mode: "insensitive" } } },
        { equipment: { name: { contains: q, mode: "insensitive" } } },
      ],
    });
  }
  const own = scopeOr(scope);
  if (own) and.push({ equipment: { OR: own } });

  return and.length ? { AND: and } : {};
}

export async function list({
  q,
  date,
  dateFrom,
  dateTo,
  serial,
  equipmentId,
  projectId,
  sectorId,
  condition,
  scope,
  page,
  pageSize,
}: ListParams) {
  const where = buildWhere({
    q,
    date,
    dateFrom,
    dateTo,
    serial,
    equipmentId,
    projectId,
    condition,
    scope,
  });

  const [data, total] = await Promise.all([
    prisma.dailyLog.findMany({
      where,
      include,
      orderBy: [{ date: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.dailyLog.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

export async function listAll(params: Omit<ListParams, "page" | "pageSize">) {
  const where = buildWhere(params);
  const [data, total] = await Promise.all([
    prisma.dailyLog.findMany({ where, include, orderBy: [{ date: "desc" }, { id: "desc" }] }),
    prisma.dailyLog.count({ where }),
  ]);
  return { data, total };
}

export interface DayGridParams {
  date: string;
  projectId?: number;
  sectorId?: number;
  scope?: number[] | null;
}

type MeterSource = { date: Date; meter: number | null };
export type MeterBaseline = { date: Date; meter: number; source: "LOG" | "RESET" };

/**
 * أساس العداد لليوم المختار: أحدث قراءة قبل اليوم من سجل يومي أو من تصفير عداد.
 * دالة نقية عشان تتختبر بدون قاعدة بيانات.
 */
export function pickMeterBaseline(
  prevLog: MeterSource | null,
  reset: MeterSource | null,
): MeterBaseline | null {
  const candidates: MeterBaseline[] = [];
  if (prevLog && prevLog.meter != null) {
    candidates.push({ date: prevLog.date, meter: prevLog.meter, source: "LOG" });
  }
  if (reset && reset.meter != null) {
    candidates.push({ date: reset.date, meter: reset.meter, source: "RESET" });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.date.getTime() - a.date.getTime());
  return candidates[0];
}

/**
 * شبكة إدخال صفحة اليوم:
 * صفوف الشبكة = معدات "آخر يوم مسجّل قبل التاريخ المختار" (بنفس فلتر المشروع/القطاع
 * المخزّن على السجل وقت التسجيل)، مضاف إليها أي معدات لها سجل في التاريخ المختار نفسه.
 * ده مقصود عشان مشكلة نقل المعدات بين المشاريع: المعدة اللي اتنقلت لمشروع تاني تفضل
 * ظاهرة في شيت المشروع اللي كانت مسجّلة فيه، والفلتر ما يعتمدش على الإسناد الحالي.
 * لكل معدة نجيب سجل اليوم + آخر سجل سابق، في عدد ثابت من الاستعلامات (بدون طلب لكل معدة).
 * قراءة فقط، ونفس نطاق المشاريع المستخدم في باقي صفحات اليوم.
 */
export async function dayGrid({ date, projectId, sectorId, scope }: DayGridParams) {
  const day = toDate(date);

  // فلتر المشروع/القطاع والنطاق على إسناد المعدة الحالي:
  // المعدة المترحّلة تفضل ظاهرة كل يوم لحد ما يتم نقلها، وأول ما تنقل
  // تختفي من مشروعها القديم وتظهر في المشروع الجديد.
  const eqAnd: Prisma.EquipmentWhereInput[] = [];
  if (projectId) eqAnd.push({ projectId });
  if (sectorId) eqAnd.push({ sectorId });
  const own = scopeOr(scope);
  if (own) eqAnd.push({ OR: own });
  const equipmentWhere: Prisma.EquipmentWhereInput = eqAnd.length ? { AND: eqAnd } : {};
  const baseWhere: Prisma.DailyLogWhereInput = eqAnd.length ? { equipment: equipmentWhere } : {};

  // آخر يوم مسجّل قبل التاريخ المختار (ضمن الفلتر والنطاق) هو مصدر صفوف الشبكة
  const lastLog = await prisma.dailyLog.findFirst({
    where: { AND: [baseWhere, { date: { lt: day } }] },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    select: { date: true },
  });
  const lastLogDate = lastLog?.date ?? null;

  const todayLogs = await prisma.dailyLog.findMany({ where: { AND: [baseWhere, { date: day }] } });

  // آخر سجل سابق لكل معدة (مش بس المعدات اللي سجلت في آخر يوم عام):
  // المعدة اللي بياناتها ماتغيرتش يوم ما بتفضلش موجودة في الشبكة اليوم التالي
  // لحد ما تتسجل لها بيانات جديدة أو تتحذف من المشروع.
  const prevLogs = await prisma.dailyLog.findMany({
    where: { AND: [baseWhere, { date: { lt: day } }] },
    orderBy: [{ equipmentId: "asc" }, { date: "desc" }, { id: "desc" }],
    distinct: ["equipmentId"],
    select: {
      id: true,
      date: true,
      equipmentId: true,
      endMeter: true,
      operatingHours: true,
      diesel: true,
      productivityType: true,
      productivityCount: true,
      condition: true,
      conditionNote: true,
      notes: true,
    },
  });

  const rowIds = new Set<number>();
  for (const log of prevLogs) rowIds.add(log.equipmentId);
  for (const log of todayLogs) rowIds.add(log.equipmentId);

  if (rowIds.size === 0) {
    return {
      date,
      lastLogDate: lastLogDate ? isoDay(lastLogDate) : (null as string | null),
      total: 0,
      recordedToday: 0,
      entries: [],
    };
  }

  const ids = [...rowIds];
  const equipment = await prisma.equipment.findMany({
    // المعدات المحذوفة من المشروع (projectId = null) لا ترجع للظهور بالترحيل
    where: { AND: [{ id: { in: ids } }, { projectId: { not: null } }, ...eqAnd] },
    select: {
      id: true,
      code: true,
      name: true,
      trackingMode: true,
      projectId: true,
      sectorId: true,
      project: { select: { id: true, code: true, name: true } },
      sector: { select: { id: true, name: true } },
    },
    orderBy: { code: "asc" },
  });

  if (equipment.length === 0) {
    return {
      date,
      lastLogDate: lastLogDate ? isoDay(lastLogDate) : (null as string | null),
      total: 0,
      recordedToday: 0,
      entries: [],
    };
  }

  const eqIds = equipment.map((e) => e.id);

  // تصفير العدادات ممكن يكون أحدث من آخر سجل — لازم يبقى أساس العداد
  const resets = await prisma.meterReset.findMany({
    where: { equipmentId: { in: eqIds }, hours: { not: null }, date: { lt: day } },
    orderBy: [{ date: "desc" }, { id: "desc" }],
    select: { equipmentId: true, date: true, hours: true },
  });

  const todayByEquipment = new Map(todayLogs.map((log) => [log.equipmentId, log]));
  const prevByEquipment = new Map(prevLogs.map((log) => [log.equipmentId, log]));
  const resetByEquipment = new Map<number, MeterSource>();
  for (const reset of resets) {
    if (!resetByEquipment.has(reset.equipmentId)) {
      resetByEquipment.set(reset.equipmentId, { date: reset.date, meter: reset.hours });
    }
  }

  const entries = equipment.map((eq) => {
    const previous = prevByEquipment.get(eq.id) ?? null;
    const baseline = pickMeterBaseline(
      previous ? { date: previous.date, meter: previous.endMeter } : null,
      resetByEquipment.get(eq.id) ?? null,
    );
    return {
      equipment: eq,
      today: todayByEquipment.get(eq.id) ?? null,
      previous,
      baseline,
    };
  });

  return {
    date,
    lastLogDate: lastLogDate ? isoDay(lastLogDate) : null,
    total: entries.length,
    recordedToday: entries.reduce((n, e) => n + (e.today ? 1 : 0), 0),
    entries,
  };
}

/** أنواع الإنتاجية الأكثر استخدامًا — تُعرض كاقتراحات في خانة النوع */
export async function productivityTypes(scope?: number[] | null) {
  const grouped = await prisma.dailyLog.groupBy({
    by: ["productivityType"],
    where: { ...buildWhere({ scope }), NOT: [{ productivityType: null }, { productivityType: "" }] },
    _count: { productivityType: true },
    orderBy: { _count: { productivityType: "desc" } },
    take: 15,
  });
  return grouped.map((g) => g.productivityType).filter((v): v is string => v !== null);
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function exportRows(params: Omit<ListParams, "page" | "pageSize">) {
  const rows = await prisma.dailyLog.findMany({
    where: buildWhere(params),
    include,
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });

  const lines = [DAILYLOG_CSV_HEADERS.join(",")];
  for (const r of rows) {
    lines.push(buildDailyLogExportRow(r).map(csvCell).join(","));
  }

  return "\uFEFF" + lines.join("\r\n");
}

export async function get(id: number, scope?: number[] | null) {
  const record = await prisma.dailyLog.findUnique({ where: { id }, include });
  if (!record) {
    throw Object.assign(new Error("السجل غير موجود"), { status: 404 });
  }
  if (scope) {
    const eq = await prisma.equipment.findUnique({ where: { id: record.equipmentId }, select: { projectId: true } });
    if (eq && (eq.projectId == null || !scope.includes(eq.projectId))) {
      throw Object.assign(new Error("السجل غير مصرح به"), { status: 404 });
    }
  }
  return record;
}
