import { Router } from "express";
import {
  appealComment,
  createComment,
  getComments,
  getUserFeedback,
  reactToComment,
  reportComment,
  submitFeedback
} from "../controllers/socialController.js";

const router = Router();

router.get("/comments/:newsId", getComments);
router.post("/comments/:newsId", createComment);
router.post("/comments/:commentId/react", reactToComment);
router.post("/comments/:commentId/report", reportComment);
router.post("/comments/:commentId/appeal", appealComment);
router.post("/feedback", submitFeedback);
router.get("/feedback/:userId", getUserFeedback);

export default router;
