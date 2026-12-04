import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const loginSchema = z.object({
  username: z.string().min(1, "اسم المستخدم مطلوب"),
  password: z.string().min(1, "كلمة المرور مطلوبة"),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const referenceDataCreateSchema = z.object({
  name: z.string().trim().min(1, "الاسم مطلوب").max(200, "الاسم طويل جدًا"),
  isActive: z.boolean().optional().default(true),
});

export const referenceDataUpdateSchema = z.object({
  name: z.string().trim().min(1, "الاسم مطلوب").max(200, "الاسم طويل جدًا").optional(),
  isActive: z.boolean().optional(),
}).refine((v) => v.name !== undefined || v.isActive !== undefined, {
  message: "يجب توفير حقل واحد على الأقل للتحديث",
});

export const permitItemSchema = z.object({
  itemName: z.string().trim().min(1, "اسم الصنف مطلوب").max(300, "اسم الصنف طويل جدًا"),
  itemCode: z.string().trim().max(100, "كود الصنف طويل جدًا").nullable().optional(),
  equipmentCode: z.string().trim().max(100, "كود المعدة طويل جدًا").nullable().optional(),
  quantity: z.number().nonnegative("الكمية يجب أن تكون صفرًا أو أكثر").nullable().optional(),
  unitId: z.string().uuid("معرّف الوحدة غير صالح").nullable().optional(),
  unitText: z.string().trim().max(100, "اسم الوحدة طويل جدًا").nullable().optional(),
  notes: z.string().trim().max(1000, "الملاحظات طويلة جدًا").nullable().optional(),
});

// Free-text fields are the primary input for new clients. The legacy UUID
// fields remain optional so older desktop clients keep working.
const permitBaseSchema = z.object({
  permitNumber: z.string().trim().min(1, "رقم الإذن مطلوب").max(100, "رقم الإذن طويل جدًا"),
  permitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الإذن غير صالح"),
  projectId: z.string().uuid("المشروع غير صالح").nullable().optional(),
  projectText: z.string().trim().max(200, "اسم المشروع طويل جدًا").nullable().optional(),
  sectorId: z.string().uuid("القطاع غير صالح").nullable().optional(),
  requestingEntityId: z.string().uuid("جهة الطالب غير صالحة").nullable().optional(),
  sectorText: z.string().trim().max(200, "القطاع طويل جدًا").nullable().optional(),
  requestingEntityText: z.string().trim().max(200, "جهة الطلب طويلة جدًا").nullable().optional(),
  notes: z.string().trim().max(2000, "الملاحظات طويلة جدًا").nullable().optional(),
  // Defensive transport cap only; the business rule remains "at least one item".
  items: z.array(permitItemSchema).min(1, "يجب إضافة صنف واحد على الأقل").max(1000, "عدد الأصناف كبير جدًا"),
});

function requireProject(value: { projectId?: string | null; projectText?: string | null }) {
  return Boolean(value.projectId || (value.projectText && value.projectText.length > 0));
}

function requireRequestingEntity(value: { requestingEntityId?: string | null; requestingEntityText?: string | null }) {
  return Boolean(value.requestingEntityId || (value.requestingEntityText && value.requestingEntityText.length > 0));
}

export const createPermitSchema = permitBaseSchema.refine(requireProject, {
  message: "المشروع مطلوب",
  path: ["projectText"],
}).refine(requireRequestingEntity, {
  message: "جهة الطلب مطلوبة",
  path: ["requestingEntityText"],
});

export const updatePermitSchema = permitBaseSchema.extend({
  version: z.number().int().positive("إصدار السجل غير صالح"),
}).refine(requireProject, {
  message: "المشروع مطلوب",
  path: ["projectText"],
}).refine(requireRequestingEntity, {
  message: "جهة الطلب مطلوبة",
  path: ["requestingEntityText"],
});

export type ReferenceDataCreateInput = z.infer<typeof referenceDataCreateSchema>;
export type ReferenceDataUpdateInput = z.infer<typeof referenceDataUpdateSchema>;
export type PermitItemInput = z.infer<typeof permitItemSchema>;
export type CreatePermitInput = z.infer<typeof createPermitSchema>;
export type UpdatePermitInput = z.infer<typeof updatePermitSchema>;

export const syncOperationSchema = z.object({
  operationId: z.string().uuid(),
  idempotencyKey: z.string().min(1).max(200),
  entityType: z.literal("disbursement_permit"),
  entityId: z.string().uuid(),
  operationType: z.enum(["create", "update", "delete"]),
  baseVersion: z.number().int().positive().nullable().optional(),
  payload: z.unknown(),
  occurredAt: z.string().optional(),
});

export const syncPushSchema = z.object({
  deviceId: z.string().uuid(),
  operations: z.array(syncOperationSchema).min(1).max(100),
});

export const syncPullSchema = z.object({
  deviceId: uuidSchema,
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export type SyncOperationInput = z.infer<typeof syncOperationSchema>;
export type SyncPushInput = z.infer<typeof syncPushSchema>;
export type SyncPullInput = z.infer<typeof syncPullSchema>;
