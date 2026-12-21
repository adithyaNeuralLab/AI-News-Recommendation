import { Router } from "express";
import {
  createInteraction,
  getInteractions,
  recordImplicitSignals,
  removeInteraction
} from "../controllers/interactionController.js";

const router = Router();

router.post("/", createInteraction);
router.post("/implicit", recordImplicitSignals);
router.delete("/", removeInteraction);
router.get("/:userId", getInteractions);

export default router;
