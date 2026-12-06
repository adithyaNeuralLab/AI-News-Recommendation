import { Router } from "express";
import {
  chatAssistant,
  compareClusterOrArticles,
  getDigest,
  getLanguages,
  getTimeline,
  translateArticle
} from "../controllers/assistantController.js";

const router = Router();

router.post("/chat", chatAssistant);
router.post("/translate", translateArticle);
router.get("/languages", getLanguages);
router.get("/digest/:userId", getDigest);
router.get("/compare", compareClusterOrArticles);
router.get("/timeline/:clusterId", getTimeline);

export default router;
