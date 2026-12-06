import { Router } from "express";
import {
  createPublisher,
  getPublishers,
  getRssStatus,
  toggleFollowPublisher,
  triggerRssSync
} from "../controllers/publisherController.js";

const router = Router();

router.get("/", getPublishers);
router.post("/", createPublisher);
router.post("/:publisherId/follow", toggleFollowPublisher);
router.post("/rss/sync", triggerRssSync);
router.get("/rss/status", getRssStatus);

export default router;
