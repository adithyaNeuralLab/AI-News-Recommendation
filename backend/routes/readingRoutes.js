import { Router } from "express";
import {
  addArticleToCollection,
  createAnnotation,
  createCollection,
  deleteAnnotation,
  deleteCollection,
  exportCollection,
  exportUserAnnotations,
  getArticleFullText,
  getPublicCollectionBySlug,
  getReadLaterQueue,
  getShareCardSvg,
  listAnnotations,
  listUserCollections,
  removeArticleFromCollection,
  reorderCollectionItems,
  updateAnnotation,
  updateCollection
} from "../controllers/readingController.js";

const router = Router();

// Full-text extraction, shareable SVG card & read-later queue
router.get("/reading/articles/:newsId/fulltext", getArticleFullText);
router.get("/reading/articles/:newsId/share-card.svg", getShareCardSvg);
router.get("/reading/queue/:userId", getReadLaterQueue);

// Highlights & Notes (Annotations)
router.get("/annotations/:userId/export", exportUserAnnotations);
router.get("/annotations/:userId", listAnnotations);
router.post("/annotations", createAnnotation);
router.patch("/annotations/:annotationId", updateAnnotation);
router.delete("/annotations/:annotationId", deleteAnnotation);

// Collections / Folders (public slug must precede /:userId)
router.get("/collections/public/:slug", getPublicCollectionBySlug);
router.get("/collections/:collectionId/export", exportCollection);
router.post("/collections/:collectionId/items", addArticleToCollection);
router.delete("/collections/:collectionId/items/:newsId", removeArticleFromCollection);
router.patch("/collections/:collectionId/reorder", reorderCollectionItems);
router.patch("/collections/:collectionId", updateCollection);
router.delete("/collections/:collectionId", deleteCollection);
router.get("/collections/:userId", listUserCollections);
router.post("/collections", createCollection);

export default router;
