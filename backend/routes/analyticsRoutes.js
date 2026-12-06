import { Router } from "express";
import {
  categoryAnalytics,
  keywordAnalytics,
  popularAnalytics,
  publisherAnalytics,
  userActivityAnalytics
} from "../controllers/analyticsController.js";

const router = Router();

router.get("/categories", categoryAnalytics);
router.get("/popular", popularAnalytics);
router.get("/keywords", keywordAnalytics);
router.get("/publishers", publisherAnalytics);
router.get("/user/:userId", userActivityAnalytics);

export default router;
