import { Router } from "express";
import {
  chatAssistant,
  compareClusterOrArticles,
  getDigest,
  getLanguages,
  getLlmStatus,
  getTimeline,
  streamChatAssistant,
  summarizeArticleController,
  translateArticle,
  transliterateQuery
} from "../controllers/assistantController.js";

const router = Router();

router.post("/chat", chatAssistant);
router.post("/chat/stream", streamChatAssistant);
router.post("/summarize", summarizeArticleController);
router.get("/llm/status", getLlmStatus);
router.post("/translate", translateArticle);
router.get("/transliterate", transliterateQuery);
router.get("/languages", getLanguages);
router.get("/digest/:userId", getDigest);
router.get("/compare", compareClusterOrArticles);
router.get("/timeline/:clusterId", getTimeline);

export default router;
