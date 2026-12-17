import { Router } from "express";
import {
  getEntityLocationsHandler,
  getEntityProfileHandler,
  getTrendingHandler
} from "../controllers/intelligenceController.js";

const router = Router();

router.get("/trending", getTrendingHandler);
router.get("/entities/locations", getEntityLocationsHandler);
router.get("/entities/:name", getEntityProfileHandler);

export default router;
