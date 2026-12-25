import { Router } from "express";
import {
  getSyncSnapshot,
  getTombstonesHandler,
  pushSyncSnapshot
} from "../controllers/syncController.js";

const router = Router();

router.get("/sync/tombstones", getTombstonesHandler);
router.get("/sync/:userId", getSyncSnapshot);
router.post("/sync/:userId", pushSyncSnapshot);

export default router;
