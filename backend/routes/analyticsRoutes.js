import { Router } from "express";
import {
  categoryAnalytics,
  keywordAnalytics,
  popularAnalytics,
  userActivityAnalytics
} from "../controllers/analyticsController.js";

const router = Router();

router.get("/categories", categoryAnalytics);
router.get("/popular", popularAnalytics);
router.get("/keywords", keywordAnalytics);
router.get("/user/:userId", userActivityAnalytics);

export default router;
