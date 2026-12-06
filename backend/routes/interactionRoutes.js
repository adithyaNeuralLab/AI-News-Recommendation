import { Router } from "express";
import {
  createInteraction,
  getInteractions,
  removeInteraction
} from "../controllers/interactionController.js";

const router = Router();

router.post("/", createInteraction);
router.delete("/", removeInteraction);
router.get("/:userId", getInteractions);

export default router;
