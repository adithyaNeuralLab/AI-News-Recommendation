import { Router } from "express";
import {
  getAdminOverview,
  getRecsysEvaluation,
  moderateReport,
  runBackup,
  updateUserRole
} from "../controllers/adminController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();

router.get("/overview", requireRole("admin", "editor"), getAdminOverview);
router.get("/evaluation", requireRole("admin", "editor"), getRecsysEvaluation);
router.patch("/users/:userId/role", requireRole("admin"), updateUserRole);
router.post("/moderate", requireRole("admin", "editor"), moderateReport);
router.post("/backup", requireRole("admin"), runBackup);

export default router;
