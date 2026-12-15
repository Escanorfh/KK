import { Router } from "express";
import * as syncController from "./sync.controller";
import { requireAuth } from "../../middleware/auth.middleware";

const router = Router();

router.use(requireAuth);

router.post("/push", syncController.validatePush, syncController.push);
router.get("/pull", syncController.validatePull, syncController.pull);
router.get("/status", syncController.status);

export default router;
