import { Router } from "express";
import * as inventoryController from "./inventory.controller";
import { requireAuth, requireRole } from "../../middleware/auth.middleware";
import { validateQuery } from "../../middleware/validate.middleware";
import { inventoryQuerySchema } from "./inventory.schemas";

const router = Router();

router.use(requireAuth);

// المخزون يتبع نفس أدوار صفحة /inventory في الواجهة (+GPS كصفحات العمل الأخرى)
router.get(
  "/",
  requireRole("ROOT", "ADMIN", "MANAGER", "USER", "GPS"),
  validateQuery(inventoryQuerySchema),
  inventoryController.getInventory
);

export default router;
