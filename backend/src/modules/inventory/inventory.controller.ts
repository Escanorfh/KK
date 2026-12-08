import type { Request, Response, NextFunction } from "express";
import * as inventoryService from "./inventory.service";

export async function getInventoryItems(req: Request, res: Response, next: NextFunction) {
  try {
    const projectId = Number(req.query.projectId);
    const search = (req.query.search as string) || undefined;

    if (!Number.isInteger(projectId) || projectId <= 0) {
      return res.status(400).json({ message: "معرف المشروع غير صحيح" });
    }

    const items = await inventoryService.getInventoryItemsForProject(projectId, search);
    res.json({ data: items });
  } catch (err) {
    next(err);
  }
}

export async function getItemBalance(req: Request, res: Response, next: NextFunction) {
  try {
    const centerId = Number(req.query.centerId);
    const itemCode = req.query.itemCode as string;

    if (!Number.isInteger(centerId) || centerId <= 0 || !itemCode) {
      return res.status(400).json({ message: "معرف المركز وكود الصنف مطلوبان" });
    }

    const balance = await inventoryService.getItemBalance(centerId, itemCode);
    if (!balance) {
      return res.status(404).json({ message: "الصنف غير موجود في هذا المركز" });
    }

    res.json({ data: balance });
  } catch (err) {
    next(err);
  }
}

export async function getAllBalances(req: Request, res: Response, next: NextFunction) {
  try {
    const centerId = Number(req.query.centerId);
    const search = (req.query.search as string) || undefined;

    if (!Number.isInteger(centerId) || centerId <= 0) {
      return res.status(400).json({ message: "معرف المركز غير صحيح" });
    }

    const balances = await inventoryService.getAllBalances(centerId, search);
    res.json({ data: balances });
  } catch (err) {
    next(err);
  }
}
