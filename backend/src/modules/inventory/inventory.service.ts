import prisma from "../../config/prisma";
import { logAudit } from "../../utils/audit";

const ZERO_BALANCE = 0;

/**
 * جلب الأصناف المتاحة في مخزون مشروع معين (للـ Autocomplete في أمر الشغل)
 */
export async function getInventoryItemsForProject(projectId: number, search?: string) {
  // الحصول على مركز EFMS للمشروع (أو إنشاء مركز افتراضي للمشروع)
  const center = await prisma.inventoryCenter.findFirst({
    where: { centerCode: "EFMS", isActive: true },
    select: { id: true },
  });

  if (!center) return [];

  const items = await prisma.itemBalance.findMany({
    where: {
      centerId: center.id,
      quantity: { gt: ZERO_BALANCE }, // فقط الأصناف التي لها رصيد موجب
      ...(search
        ? {
            OR: [
              { itemName: { contains: search, mode: "insensitive" as const } },
              { itemCode: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      itemCode: true,
      itemName: true,
      quantity: true,
      unit: true,
    },
    orderBy: [{ itemName: "asc" }],
    take: 20,
  });

  return items;
}

/**
 * طرح صنف من مخزون مركز عند إنشاء أمر الشغل
 */
export async function deductItemFromInventory({
  centerId,
  itemCode,
  itemName,
  quantity,
  referenceType,
  referenceId,
  createdById,
  notes,
}: {
  centerId: number;
  itemCode: string;
  itemName: string;
  quantity: number;
  referenceType: string;
  referenceId: number | null;
  createdById: number;
  notes?: string | null;
}) {
  const balance = await prisma.itemBalance.findUnique({
    where: { centerId_itemCode: { centerId, itemCode } },
  });

  if (!balance) {
    throw Object.assign(
      new Error(`الصنف "${itemName}" (${itemCode}) غير موجود في مخزون المركز`),
      { status: 400 }
    );
  }

  if (balance.quantity < quantity) {
    throw Object.assign(
      new Error(`رصيد الصنف "${itemName}" غير كافي (المتوفر: ${balance.quantity}, المطلوب: ${quantity})`),
      { status: 400 }
    );
  }

  const newQuantity = balance.quantity - quantity;

  const updated = await prisma.itemBalance.update({
    where: { centerId_itemCode: { centerId, itemCode } },
    data: {
      quantity: newQuantity,
      lastUpdatedAt: new Date(),
      ...(createdById ? { updatedById: createdById } : {}),
    },
  });

  // تسجيل الحركة في سجل الحركات
  await prisma.inventoryMovement.create({
    data: {
      centerId,
      itemCode,
      itemName,
      changeQuantity: -quantity,
      quantityAfter: newQuantity,
      referenceType,
      referenceId,
      notes,
      createdById,
    },
  });

  await logAudit(createdById, "ItemBalance", balance.id, "UPDATE", {
    itemCode,
    itemName,
    quantity,
    newQuantity,
    referenceType,
    referenceId,
  });

  return updated;
}

/**
 * إضافة صنف لمخزون مركز (لإضافة الأرصدة الأولية أو الإرجاع)
 */
export async function addItemToInventory({
  centerId,
  itemCode,
  itemName,
  quantity,
  referenceType,
  referenceId,
  createdById,
  notes,
  unit,
}: {
  centerId: number;
  itemCode: string;
  itemName: string;
  quantity: number;
  referenceType: string;
  referenceId: number | null;
  createdById: number;
  notes?: string | null;
  unit?: string | null;
}) {
  const existing = await prisma.itemBalance.findUnique({
    where: { centerId_itemCode: { centerId, itemCode } },
  });

  let updated;
  if (existing) {
    const newQuantity = existing.quantity + quantity;
    updated = await prisma.itemBalance.update({
      where: { centerId_itemCode: { centerId, itemCode } },
      data: {
        quantity: newQuantity,
        ...(itemName ? { itemName } : {}),
        ...(unit ? { unit } : {}),
        lastUpdatedAt: new Date(),
        ...(createdById ? { updatedById: createdById } : {}),
      },
    });
  } else {
    updated = await prisma.itemBalance.create({
      data: {
        centerId,
        itemCode,
        itemName,
        quantity,
        ...(unit ? { unit } : {}),
        ...(createdById ? { updatedById: createdById } : {}),
      },
    });
  }

  // تسجيل الحركة
  await prisma.inventoryMovement.create({
    data: {
      centerId,
      itemCode,
      itemName,
      changeQuantity: quantity,
      quantityAfter: updated.quantity,
      referenceType,
      referenceId,
      notes,
      createdById,
    },
  });

  await logAudit(createdById, "ItemBalance", updated.id, "UPDATE", {
    itemCode,
    itemName,
    quantity,
    newQuantity: updated.quantity,
    referenceType,
    referenceId,
  });

  return updated;
}

/**
 * جلب رصيد صنف في مركز معين
 */
export async function getItemBalance(centerId: number, itemCode: string) {
  return prisma.itemBalance.findUnique({
    where: { centerId_itemCode: { centerId, itemCode } },
    select: {
      id: true,
      itemCode: true,
      itemName: true,
      quantity: true,
      unit: true,
      lastUpdatedAt: true,
    },
  });
}

/**
 * جلب أرصدة جميع الأصناف في مركز معين
 */
export async function getAllBalances(centerId: number, search?: string) {
  return prisma.itemBalance.findMany({
    where: {
      centerId,
      ...(search
        ? {
            OR: [
              { itemName: { contains: search, mode: "insensitive" as const } },
              { itemCode: { contains: search, mode: "insensitive" as const } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      itemCode: true,
      itemName: true,
      quantity: true,
      unit: true,
      lastUpdatedAt: true,
    },
    orderBy: [{ itemName: "asc" }],
  });
}
