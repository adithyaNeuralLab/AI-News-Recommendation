import { buildOpenApiSpec } from "../services/openapiService.js";
import { getUserApiUsageSummary } from "../services/apiKeyService.js";
import {
  deleteWebhook,
  deliverWebhookEvent,
  listUserWebhooks,
  listWebhookDeliveries,
  registerWebhook
} from "../services/webhookService.js";
import Webhook from "../models/Webhook.js";
import {
  buildAtomFeed,
  buildJsonFeed,
  buildRss2Feed,
  getFeedArticlesByCollectionSlug,
  getFeedArticlesByEntity,
  getFeedArticlesByTopic,
  getLatestFeedArticles
} from "../services/feedExportService.js";
import {
  TRACKING_PIXEL_GIF,
  confirmNewsletterSubscription,
  listNewsletterTemplates,
  recordNewsletterClick,
  recordNewsletterOpen,
  renderNewsletterPreview,
  sendNewsletterCampaign,
  subscribeNewsletter,
  unsubscribeNewsletter,
  upsertNewsletterTemplate
} from "../services/newsletterService.js";
import NewsletterSubscription from "../models/NewsletterSubscription.js";
import { recordAuditEvent } from "../services/auditService.js";
import { isValidEmail, isValidId, sanitizeString } from "../middleware/validate.js";

function resolveBaseUrl(req) {
  return req.get("host") ? `${req.protocol || "http"}://${req.get("host")}` : "http://localhost:5000";
}

function resolveActorUserId(req) {
  return req.authUser?.userId || sanitizeString(req.query?.userId || req.body?.userId || "", 64);
}

// ---------------------------------------------------------------------------
// OpenAPI 3.1 Spec
// ---------------------------------------------------------------------------

export function getOpenApiSpecHandler(req, res) {
  const spec = buildOpenApiSpec({ baseUrl: resolveBaseUrl(req) });
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.json(spec);
}

// ---------------------------------------------------------------------------
// Developer Usage Dashboard
// ---------------------------------------------------------------------------

export async function getDeveloperUsageHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });

    const [usage, webhooks, subscriptions] = await Promise.all([
      getUserApiUsageSummary(userId),
      listUserWebhooks(userId),
      NewsletterSubscription.find({ userId }).sort({ createdAt: -1 }).lean()
    ]);

    return res.json({
      ...usage,
      webhookCount: webhooks.length,
      newsletterSubscriptions: subscriptions.map(s => ({
        subscriptionId: s.subscriptionId,
        email: s.email,
        topics: s.topics,
        status: s.status,
        trackingOptIn: Boolean(s.trackingOptIn)
      }))
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Webhooks Management & Delivery Logs
// ---------------------------------------------------------------------------

export async function listWebhooksHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    const hooks = await listUserWebhooks(userId);
    return res.json({ count: hooks.length, webhooks: hooks });
  } catch (error) {
    return next(error);
  }
}

export async function createWebhookHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const name = sanitizeString(req.body?.name || "", 100);
    const url = sanitizeString(req.body?.url || "", 500);
    const events = Array.isArray(req.body?.events) ? req.body.events : ["article.breaking"];
    if (!isValidId(userId)) return res.status(400).json({ message: "Valid userId required" });
    if (name.length < 2) return res.status(400).json({ message: "Webhook name must be at least 2 characters" });

    const created = await registerWebhook({ userId, name, url, events });
    await recordAuditEvent({
      req,
      action: "webhook_created",
      actorUserId: userId,
      targetType: "webhook",
      targetId: created.webhookId,
      diff: { url: created.url, events: created.events }
    });
    return res.status(201).json(created);
  } catch (error) {
    return next(error);
  }
}

export async function deleteWebhookHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const webhookId = sanitizeString(req.params.webhookId || "", 64);
    if (!isValidId(userId) || !isValidId(webhookId)) {
      return res.status(400).json({ message: "Valid userId and webhookId required" });
    }
    const deleted = await deleteWebhook({ userId, webhookId });
    if (!deleted) return res.status(404).json({ message: "Webhook not found" });
    return res.json({ deleted: true, webhookId });
  } catch (error) {
    return next(error);
  }
}

export async function listWebhookDeliveriesHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const webhookId = sanitizeString(req.params.webhookId || "", 64);
    if (!isValidId(webhookId)) return res.status(400).json({ message: "Valid webhookId required" });

    const deliveries = await listWebhookDeliveries({
      webhookId,
      userId: isValidId(userId) ? userId : ""
    });
    return res.json({ count: deliveries.length, deliveries });
  } catch (error) {
    return next(error);
  }
}

export async function testWebhookHandler(req, res, next) {
  try {
    const userId = resolveActorUserId(req);
    const webhookId = sanitizeString(req.params.webhookId || "", 64);
    if (!isValidId(userId) || !isValidId(webhookId)) {
      return res.status(400).json({ message: "Valid userId and webhookId required" });
    }
    const hook = await Webhook.findOne({ webhookId, userId }).lean();
    if (!hook) return res.status(404).json({ message: "Webhook not found" });

    const event = hook.events?.[0] || "article.breaking";
    const delivery = await deliverWebhookEvent(hook, event, {
      test: true,
      message: "AI NewsHub webhook connectivity verification"
    });
    return res.json({ tested: true, delivery });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Output Feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1)
// ---------------------------------------------------------------------------

function resolveFeedFormat(req) {
  const raw = String(req.params.format || req.query.format || "rss").trim().toLowerCase();
  if (raw === "atom" || raw === "xml-atom") return "atom";
  if (raw === "json" || raw === "jsonfeed") return "json";
  return "rss";
}

function sendFormattedFeed(req, res, { title, description, items }) {
  const format = resolveFeedFormat(req);
  const baseUrl = resolveBaseUrl(req);
  const selfUrl = `${baseUrl}${req.originalUrl}`;

  if (format === "json") {
    res.setHeader("Content-Type", "application/feed+json; charset=utf-8");
    return res.json(buildJsonFeed({ title, description, homePageUrl: baseUrl, feedUrl: selfUrl, items }));
  }
  if (format === "atom") {
    res.setHeader("Content-Type", "application/atom+xml; charset=utf-8");
    return res.send(buildAtomFeed({ title, subtitle: description, link: baseUrl, selfUrl, items }));
  }
  res.setHeader("Content-Type", "application/rss+xml; charset=utf-8");
  return res.send(buildRss2Feed({ title, description, link: baseUrl, selfUrl, items }));
}

export async function latestOutputFeedHandler(req, res, next) {
  try {
    const items = await getLatestFeedArticles(25);
    return sendFormattedFeed(req, res, {
      title: "AI NewsHub — Latest News",
      description: "Latest AI-analyzed and fact-checked stories from AI NewsHub",
      items
    });
  } catch (error) {
    return next(error);
  }
}

export async function topicOutputFeedHandler(req, res, next) {
  try {
    const topic = sanitizeString(req.params.topic || "", 80);
    if (!topic) return res.status(400).json({ message: "Topic is required" });
    const items = await getFeedArticlesByTopic(topic, 25);
    return sendFormattedFeed(req, res, {
      title: `AI NewsHub — Topic: ${topic}`,
      description: `Latest curated news covering ${topic}`,
      items
    });
  } catch (error) {
    return next(error);
  }
}

export async function entityOutputFeedHandler(req, res, next) {
  try {
    const name = sanitizeString(req.params.name || "", 120);
    if (!name) return res.status(400).json({ message: "Entity name is required" });
    const items = await getFeedArticlesByEntity(name, 25);
    return sendFormattedFeed(req, res, {
      title: `AI NewsHub — Entity: ${name}`,
      description: `Coverage mentioning ${name} on AI NewsHub`,
      items
    });
  } catch (error) {
    return next(error);
  }
}

export async function collectionOutputFeedHandler(req, res, next) {
  try {
    const slug = sanitizeString(req.params.slug || "", 120);
    const data = await getFeedArticlesByCollectionSlug(slug);
    if (!data) return res.status(404).json({ message: "Public collection not found" });
    return sendFormattedFeed(req, res, {
      title: `AI NewsHub Collection — ${data.collection.name}`,
      description: data.collection.description || `Public reading collection ${data.collection.name}`,
      items: data.items
    });
  } catch (error) {
    return next(error);
  }
}

// ---------------------------------------------------------------------------
// Topic Newsletter Builder (Double Opt-In, Templates, Preview, Opt-In Tracking)
// ---------------------------------------------------------------------------

export async function subscribeNewsletterHandler(req, res, next) {
  try {
    const email = sanitizeString(req.body?.email || "", 160).toLowerCase();
    const userId = resolveActorUserId(req);
    const topics = Array.isArray(req.body?.topics) ? req.body.topics : ["Technology", "AI"];
    const trackingOptIn = Boolean(req.body?.trackingOptIn);

    if (!isValidEmail(email)) {
      return res.status(400).json({ message: "Valid email address is required" });
    }

    const result = await subscribeNewsletter({
      email,
      userId: isValidId(userId) ? userId : "",
      topics,
      trackingOptIn,
      baseUrl: resolveBaseUrl(req)
    });
    return res.status(201).json(result);
  } catch (error) {
    return next(error);
  }
}

export async function confirmNewsletterHandler(req, res, next) {
  try {
    const token = sanitizeString(req.query?.token || req.body?.token || "", 120);
    const confirmed = await confirmNewsletterSubscription(token);
    if (!confirmed) return res.status(400).json({ message: "Invalid or expired confirmation token" });
    return res.json({
      confirmed: true,
      subscriptionId: confirmed.subscriptionId,
      email: confirmed.email,
      topics: confirmed.topics,
      trackingOptIn: confirmed.trackingOptIn
    });
  } catch (error) {
    return next(error);
  }
}

export async function unsubscribeNewsletterHandler(req, res, next) {
  try {
    const token = sanitizeString(req.query?.token || req.body?.token || "", 120);
    const updated = await unsubscribeNewsletter(token);
    if (!updated) return res.status(400).json({ message: "Invalid unsubscribe token" });
    return res.json({ unsubscribed: true, email: updated.email });
  } catch (error) {
    return next(error);
  }
}

export async function listNewsletterTemplatesHandler(_req, res, next) {
  try {
    const templates = await listNewsletterTemplates();
    return res.json({ count: templates.length, templates });
  } catch (error) {
    return next(error);
  }
}

export async function upsertNewsletterTemplateHandler(req, res, next) {
  try {
    const name = sanitizeString(req.body?.name || "", 120);
    const subject = sanitizeString(req.body?.subject || "", 200);
    if (name.length < 2 || subject.length < 3) {
      return res.status(400).json({ message: "Template name and subject are required" });
    }
    const saved = await upsertNewsletterTemplate({
      templateId: sanitizeString(req.body?.templateId || "", 80),
      name,
      subject,
      introText: sanitizeString(req.body?.introText || "", 2000),
      footerText: sanitizeString(req.body?.footerText || "", 1000),
      topics: Array.isArray(req.body?.topics) ? req.body.topics : ["Technology"],
      updatedBy: req.authUser?.userId || "admin"
    });
    return res.json(saved);
  } catch (error) {
    return next(error);
  }
}

export async function previewNewsletterHandler(req, res, next) {
  try {
    const templateId = sanitizeString(req.params.templateId || "", 80);
    const preview = await renderNewsletterPreview(templateId, { baseUrl: resolveBaseUrl(req) });
    return res.json(preview);
  } catch (error) {
    return next(error);
  }
}

export async function sendNewsletterCampaignHandler(req, res, next) {
  try {
    const templateId = sanitizeString(req.params.templateId || "", 80);
    const result = await sendNewsletterCampaign(templateId, { baseUrl: resolveBaseUrl(req) });
    await recordAuditEvent({
      req,
      action: "newsletter_campaign_sent",
      targetType: "newsletter",
      targetId: templateId,
      diff: { sentCount: result.sentCount }
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function trackNewsletterOpenHandler(req, res) {
  const subscriptionId = sanitizeString(req.params.subscriptionId || "", 64);
  const templateId = sanitizeString(req.params.templateId || "", 80);
  await recordNewsletterOpen(subscriptionId, templateId).catch(() => {});
  res.setHeader("Content-Type", "image/gif");
  res.setHeader("Cache-Control", "no-store");
  return res.end(TRACKING_PIXEL_GIF);
}

export async function trackNewsletterClickHandler(req, res) {
  const subscriptionId = sanitizeString(req.params.subscriptionId || "", 64);
  const templateId = sanitizeString(req.params.templateId || "", 80);
  const rawUrl = String(req.query?.url || "");
  const { target } = await recordNewsletterClick(subscriptionId, templateId, rawUrl).catch(() => ({
    target: "/"
  }));
  return res.redirect(302, target);
}
