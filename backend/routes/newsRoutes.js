import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import {
  createNews,
  deleteNews,
  fetchNews,
  getArticleFactCheck,
  getNews,
  getNewsById,
  getRelatedNews,
  pinFactCheckOverride,
  removeFactCheckOverride,
  semanticSearchNews
} from "../controllers/newsController.js";

const router = Router();

router.get("/", getNews);
router.get("/semantic-search", semanticSearchNews);
router.get("/:newsId/related", getRelatedNews);
router.get("/:newsId/fact-check", getArticleFactCheck);
router.post("/:newsId/fact-check/override", requireRole("editor", "admin"), pinFactCheckOverride);
router.delete("/:newsId/fact-check/override", requireRole("editor", "admin"), removeFactCheckOverride);
router.get("/:newsId", getNewsById);
router.post("/", createNews);
router.post("/fetch/live", fetchNews);
router.delete("/:newsId", deleteNews);

export default router;
