import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import {
  createPublisher,
  getPublishers,
  getRssStatus,
  toggleFollowPublisher,
  triggerReputationRecompute,
  triggerRssSync
} from "../controllers/publisherController.js";

const router = Router();

router.get("/", getPublishers);
router.post("/", createPublisher);
router.post("/:publisherId/follow", toggleFollowPublisher);
router.post("/rss/sync", triggerRssSync);
router.get("/rss/status", getRssStatus);
router.post("/reputation/recompute", requireRole("editor", "admin"), triggerReputationRecompute);

export default router;
