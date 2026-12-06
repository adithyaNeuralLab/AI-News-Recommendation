import { Router } from "express";
import {
  createNews,
  deleteNews,
  fetchNews,
  getNews,
  getNewsById
} from "../controllers/newsController.js";

const router = Router();

router.get("/", getNews);
router.get("/:newsId", getNewsById);
router.post("/", createNews);
router.post("/fetch/live", fetchNews);
router.delete("/:newsId", deleteNews);

export default router;
