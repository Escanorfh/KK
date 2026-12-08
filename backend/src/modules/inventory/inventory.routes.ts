import { Router } from "express";
import * as inventoryController from "./inventory.controller";
import { requireAuth } from "../../middleware/auth.middleware";

const router = Router();

router.use(requireAuth);

/**
 * GET /api/inventory/items?projectId=:id&search=:term
 * جلب الأصناف المتاحة في مخزون مشروع (للـ Autocomplete)
 */
router.get("/items", inventoryController.getInventoryItems);

/**
 * GET /api/inventory/balance?centerId=:id&itemCode=:code
 * جلب رصيد صنف في مركز
 */
router.get("/balance", inventoryController.getItemBalance);

/**
 * GET /api/inventory/balances?centerId=:id&search=:term
 * جلب أرصدة جميع الأصناف في مركز
 */
router.get("/balances", inventoryController.getAllBalances);

export default router;
