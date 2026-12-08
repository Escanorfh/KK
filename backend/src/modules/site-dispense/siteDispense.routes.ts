import { Router } from "express";
import type { Request } from "express";
import { requireAuth } from "../../middleware/auth.middleware";
import * as managers from "../../utils/managers";

/** تمرير معاملات الاستعلام كما هي إلى نظام المديرين (project_id/page/per_page...) */
function queryString(req: Request): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === "string") params.set(key, value);
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

const router = Router();
router.use(requireAuth);

router.get("/", async (req, res, next) => {
  try {
    res.json(await managers.listSiteDispenseRequests(queryString(req)));
  } catch (err) {
    next(err);
  }
});

// مسار البنود المسطّح — يجب أن يسبق /:id
router.get("/items", async (req, res, next) => {
  try {
    res.json(await managers.listSiteDispenseItems(queryString(req)));
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ message: "معرف طلب الصرف غير صحيح" });
  }
  try {
    res.json(await managers.getSiteDispenseRequest(id));
  } catch (err) {
    next(err);
  }
});

export default router;

const managersRouter = Router();
managersRouter.use(requireAuth);

/** مشاريع نظام المديرين المصرّح بها للتوكن (لقائمة اختيار مشروع صفحة المخزون) */
managersRouter.get("/projects", async (_req, res, next) => {
  try {
    res.json(await managers.managersProjects());
  } catch (err) {
    next(err);
  }
});

export { managersRouter as managersRoutes };
