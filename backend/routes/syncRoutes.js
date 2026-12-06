import { Router } from "express";
import {
  getNotifications,
  getSyncSnapshot,
  markNotificationsRead,
  pushSyncSnapshot
} from "../controllers/syncController.js";

const router = Router();

router.get("/sync/:userId", getSyncSnapshot);
router.post("/sync/:userId", pushSyncSnapshot);
router.get("/notifications/:userId", getNotifications);
router.patch("/notifications/:userId/read", markNotificationsRead);

export default router;
