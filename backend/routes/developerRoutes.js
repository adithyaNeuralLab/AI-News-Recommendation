import { Router } from "express";
import {
  collectionOutputFeedHandler,
  confirmNewsletterHandler,
  createWebhookHandler,
  deleteWebhookHandler,
  entityOutputFeedHandler,
  getDeveloperUsageHandler,
  getOpenApiSpecHandler,
  latestOutputFeedHandler,
  listNewsletterTemplatesHandler,
  listWebhookDeliveriesHandler,
  listWebhooksHandler,
  previewNewsletterHandler,
  sendNewsletterCampaignHandler,
  subscribeNewsletterHandler,
  testWebhookHandler,
  topicOutputFeedHandler,
  trackNewsletterClickHandler,
  trackNewsletterOpenHandler,
  unsubscribeNewsletterHandler,
  upsertNewsletterTemplateHandler
} from "../controllers/developerController.js";
import { requireRole } from "../middleware/auth.js";

const router = Router();

// OpenAPI 3.1 spec JSON
router.get("/openapi.json", getOpenApiSpecHandler);

// Public API Usage Dashboard & Webhooks
router.get("/developer/usage", getDeveloperUsageHandler);
router.get("/developer/webhooks", listWebhooksHandler);
router.post("/developer/webhooks", createWebhookHandler);
router.delete("/developer/webhooks/:webhookId", deleteWebhookHandler);
router.get("/developer/webhooks/:webhookId/deliveries", listWebhookDeliveriesHandler);
router.post("/developer/webhooks/:webhookId/test", testWebhookHandler);

// Output Feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1)
router.get("/feeds/latest.:format", latestOutputFeedHandler);
router.get("/feeds/latest", latestOutputFeedHandler);
router.get("/feeds/topic/:topic.:format", topicOutputFeedHandler);
router.get("/feeds/topic/:topic", topicOutputFeedHandler);
router.get("/feeds/entity/:name.:format", entityOutputFeedHandler);
router.get("/feeds/entity/:name", entityOutputFeedHandler);
router.get("/feeds/collection/:slug.:format", collectionOutputFeedHandler);
router.get("/feeds/collection/:slug", collectionOutputFeedHandler);

// Topic Newsletters (Double Opt-In, Templates, Preview, Opt-In Tracking)
router.post("/newsletters/subscribe", subscribeNewsletterHandler);
router.get("/newsletters/confirm", confirmNewsletterHandler);
router.post("/newsletters/confirm", confirmNewsletterHandler);
router.get("/newsletters/unsubscribe", unsubscribeNewsletterHandler);
router.post("/newsletters/unsubscribe", unsubscribeNewsletterHandler);
router.get("/newsletters/track/open/:subscriptionId/:templateId.gif", trackNewsletterOpenHandler);
router.get("/newsletters/track/click/:subscriptionId/:templateId", trackNewsletterClickHandler);

router.get("/newsletters/templates", requireRole("admin", "editor"), listNewsletterTemplatesHandler);
router.post("/newsletters/templates", requireRole("admin", "editor"), upsertNewsletterTemplateHandler);
router.get("/newsletters/templates/:templateId/preview", requireRole("admin", "editor"), previewNewsletterHandler);
router.post("/newsletters/templates/:templateId/send", requireRole("admin"), sendNewsletterCampaignHandler);

export default router;
