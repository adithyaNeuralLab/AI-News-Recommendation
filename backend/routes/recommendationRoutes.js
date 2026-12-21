import { Router } from "express";
import {
  completeOnboardingCalibration,
  getOnboardingCalibration,
  getRecommendations
} from "../controllers/recommendationController.js";

const router = Router();

router.get("/:userId/onboarding", getOnboardingCalibration);
router.post("/:userId/onboarding", completeOnboardingCalibration);
router.get("/:userId", getRecommendations);

export default router;
