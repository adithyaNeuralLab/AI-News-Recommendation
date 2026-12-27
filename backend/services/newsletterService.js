import crypto from "crypto";
import NewsletterSubscription from "../models/NewsletterSubscription.js";
import NewsletterTemplate from "../models/NewsletterTemplate.js";
import News from "../models/News.js";
import { sendMail } from "./mailService.js";
import { escapeTemplateHtml, renderEmailTemplate } from "../templates/index.js";
import { escapeRegExp, sanitizeHttpUrl } from "../middleware/validate.js";

// Transparent 1x1 GIF buffer returned by opt-in open-tracking endpoint
export const TRACKING_PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64"
);

export async function seedDefaultNewsletterTemplate() {
  const count = await NewsletterTemplate.countDocuments();
  if (count > 0) return;
  await NewsletterTemplate.create({
    templateId: "TPL_WEEKLY_AI",
    name: "Weekly AI & Tech Briefing",
    subject: "AI NewsHub Weekly Briefing — Top Stories in Technology & AI",
    introText: "Here are this week's highest-credibility stories selected for your followed topics.",
    footerText: "You received this email because you confirmed a topic newsletter subscription on AI NewsHub.",
    topics: ["Technology", "AI", "Science", "Business"],
    updatedBy: "system"
  });
}

/**
 * Subscribe an email to topic newsletters (double opt-in: creates pending record & sends confirmation link).
 */
export async function subscribeNewsletter({
  email,
  userId = "",
  topics = ["Technology", "AI"],
  trackingOptIn = false,
  baseUrl = "http://localhost:5000"
}) {
  const normEmail = String(email || "").trim().toLowerCase();
  const cleanTopics = Array.from(
    new Set((Array.isArray(topics) ? topics : []).map(t => String(t).trim()).filter(Boolean))
  ).slice(0, 10);
  if (!cleanTopics.length) cleanTopics.push("Technology");

  const confirmToken = crypto.randomBytes(20).toString("hex");
  const unsubscribeToken = crypto.randomBytes(20).toString("hex");

  let sub = await NewsletterSubscription.findOne({ email: normEmail });
  if (sub) {
    sub.topics = cleanTopics;
    sub.userId = userId || sub.userId;
    sub.trackingOptIn = Boolean(trackingOptIn);
    sub.status = "pending";
    sub.confirmToken = confirmToken;
    sub.unsubscribeToken = sub.unsubscribeToken || unsubscribeToken;
    await sub.save();
  } else {
    sub = await NewsletterSubscription.create({
      subscriptionId: `NWS${Date.now()}${Math.floor(Math.random() * 1000)}`,
      email: normEmail,
      userId,
      topics: cleanTopics,
      status: "pending",
      confirmToken,
      unsubscribeToken,
      trackingOptIn: Boolean(trackingOptIn)
    });
  }

  const cleanBase = baseUrl.replace(/\/$/, "");
  const confirmUrl = `${cleanBase}/api/v1/newsletters/confirm?token=${encodeURIComponent(confirmToken)}`;
  const unsubscribeUrl = `${cleanBase}/api/v1/newsletters/unsubscribe?token=${encodeURIComponent(sub.unsubscribeToken)}`;

  const { html, text } = renderEmailTemplate("newsletterConfirm", {
    topicsList: cleanTopics.join(", "),
    trackingStatus: sub.trackingOptIn ? "Opted in (open & click metrics enabled)" : "Disabled (privacy-first)",
    confirmUrl,
    unsubscribeUrl
  });

  await sendMail({
    to: normEmail,
    subject: "Confirm your AI NewsHub Topic Newsletter subscription",
    html,
    text
  }).catch(() => {});

  return {
    subscriptionId: sub.subscriptionId,
    email: sub.email,
    topics: sub.topics,
    status: sub.status,
    trackingOptIn: sub.trackingOptIn,
    confirmToken,
    unsubscribeToken: sub.unsubscribeToken
  };
}

export async function confirmNewsletterSubscription(token) {
  const clean = String(token || "").trim();
  if (!clean) return null;
  const sub = await NewsletterSubscription.findOneAndUpdate(
    { confirmToken: clean },
    { $set: { status: "confirmed", confirmedAt: new Date(), confirmToken: "" } },
    { new: true }
  ).lean();
  return sub;
}

export async function unsubscribeNewsletter(token) {
  const clean = String(token || "").trim();
  if (!clean) return null;
  const sub = await NewsletterSubscription.findOneAndUpdate(
    { unsubscribeToken: clean },
    { $set: { status: "unsubscribed", unsubscribedAt: new Date() } },
    { new: true }
  ).lean();
  return sub;
}

export async function listNewsletterTemplates() {
  await seedDefaultNewsletterTemplate();
  return NewsletterTemplate.find().sort({ updatedAt: -1 }).lean();
}

export async function upsertNewsletterTemplate({
  templateId = "",
  name,
  subject,
  introText = "",
  footerText = "",
  topics = ["Technology", "AI"],
  updatedBy = "admin"
}) {
  const id = templateId || `TPL_${Date.now()}`;
  const cleanTopics = Array.from(
    new Set((Array.isArray(topics) ? topics : []).map(t => String(t).trim()).filter(Boolean))
  ).slice(0, 10);

  return NewsletterTemplate.findOneAndUpdate(
    { templateId: id },
    {
      $set: {
        templateId: id,
        name: String(name || "Topic Newsletter").slice(0, 120),
        subject: String(subject || "AI NewsHub Topic Briefing").slice(0, 200),
        introText: String(introText || "").slice(0, 2000),
        footerText: String(footerText || "").slice(0, 1000),
        topics: cleanTopics.length ? cleanTopics : ["Technology"],
        updatedBy: String(updatedBy || "admin").slice(0, 80)
      }
    },
    { upsert: true, new: true }
  ).lean();
}

/**
 * Render HTML & plain-text preview for a newsletter template.
 * Privacy-respecting: tracking pixel & tracked click URLs are ONLY included when subscriber.trackingOptIn === true.
 */
export async function renderNewsletterPreview(
  templateId,
  { baseUrl = "http://localhost:5000", subscriber = null } = {}
) {
  await seedDefaultNewsletterTemplate();
  const tpl = await NewsletterTemplate.findOne({ templateId }).lean();
  if (!tpl) {
    const err = new Error("Newsletter template not found");
    err.status = 404;
    throw err;
  }

  const topicRx = (tpl.topics || []).map(t => new RegExp(escapeRegExp(t), "i"));
  const filter = {
    moderationStatus: { $ne: "removed" },
    "takedown.status": { $ne: "unpublished" },
    ...(topicRx.length ? { $or: [{ category: { $in: topicRx } }, { topics: { $in: topicRx } }] } : {})
  };
  let articles = await News.find(filter)
    .select("newsId title description source category url summaries credibility publishedAt")
    .sort({ publishedAt: -1 })
    .limit(6)
    .lean();

  if (!articles.length) {
    articles = await News.find({ moderationStatus: { $ne: "removed" }, "takedown.status": { $ne: "unpublished" } })
      .select("newsId title description source category url summaries credibility publishedAt")
      .sort({ publishedAt: -1 })
      .limit(5)
      .lean();
  }

  const cleanBase = baseUrl.replace(/\/$/, "");
  const trackEnabled = Boolean(subscriber?.trackingOptIn && subscriber?.subscriptionId);

  const buildArticleHref = art => {
    const dest = /^https?:\/\//i.test(art.url || "")
      ? art.url
      : `${cleanBase}/?newsId=${encodeURIComponent(art.newsId)}`;
    if (!trackEnabled) return dest;
    return `${cleanBase}/api/v1/newsletters/track/click/${encodeURIComponent(subscriber.subscriptionId)}/${encodeURIComponent(tpl.templateId)}?url=${encodeURIComponent(dest)}`;
  };

  const itemsHtml = articles
    .map(art => {
      const href = buildArticleHref(art);
      const summary = art.summaries?.short || art.description || "";
      return `<li style="margin-bottom: 14px;"><strong><a href="${escapeTemplateHtml(href)}">${escapeTemplateHtml(art.title)}</a></strong><br><span style="color:#475569;font-size:13px;">${escapeTemplateHtml(art.source)} &bull; ${escapeTemplateHtml(art.category)} &bull; ${escapeTemplateHtml(art.credibility?.label || "Corroborated")}</span><p style="margin:4px 0 0;">${escapeTemplateHtml(summary)}</p></li>`;
    })
    .join("");

  const unsubHref = subscriber?.unsubscribeToken
    ? `${cleanBase}/api/v1/newsletters/unsubscribe?token=${encodeURIComponent(subscriber.unsubscribeToken)}`
    : `${cleanBase}/api/v1/newsletters/unsubscribe`;

  const pixelHtml = trackEnabled
    ? `<img src="${escapeTemplateHtml(`${cleanBase}/api/v1/newsletters/track/open/${encodeURIComponent(subscriber.subscriptionId)}/${encodeURIComponent(tpl.templateId)}.gif`)}" width="1" height="1" alt="">`
    : "";

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${escapeTemplateHtml(tpl.subject)}</title></head><body style="font-family:system-ui,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#0f172a;"><h2 style="color:#1d4ed8;">${escapeTemplateHtml(tpl.name)}</h2><p>${escapeTemplateHtml(tpl.introText)}</p><ol>${itemsHtml}</ol><hr><p style="font-size:12px;color:#475569;">${escapeTemplateHtml(tpl.footerText)} <a href="${escapeTemplateHtml(unsubHref)}">Unsubscribe</a></p>${pixelHtml}</body></html>`;

  const text = [
    tpl.name,
    tpl.introText,
    "",
    ...articles.map((a, i) => `${i + 1}. ${a.title} (${a.source}) - ${a.summaries?.short || a.description || ""}`),
    "",
    tpl.footerText,
    `Unsubscribe: ${unsubHref}`
  ].join("\n");

  return {
    template: tpl,
    articleCount: articles.length,
    trackingIncluded: trackEnabled,
    subject: tpl.subject,
    html,
    text
  };
}

export async function sendNewsletterCampaign(templateId, { baseUrl = "http://localhost:5000" } = {}) {
  const tpl = await NewsletterTemplate.findOne({ templateId }).lean();
  if (!tpl) {
    const err = new Error("Newsletter template not found");
    err.status = 404;
    throw err;
  }

  const confirmedSubs = await NewsletterSubscription.find({ status: "confirmed" }).lean();
  const tplTopicsLower = new Set((tpl.topics || []).map(t => t.toLowerCase()));
  const matching = confirmedSubs.filter(
    s => !tplTopicsLower.size || (s.topics || []).some(t => tplTopicsLower.has(String(t).toLowerCase()))
  );

  let sentCount = 0;
  for (const sub of matching) {
    const rendered = await renderNewsletterPreview(templateId, { baseUrl, subscriber: sub });
    await sendMail({
      to: sub.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text
    }).catch(() => {});
    sentCount += 1;
  }

  await NewsletterTemplate.updateOne(
    { templateId },
    { $inc: { "stats.sentCount": sentCount }, $set: { "stats.lastSentAt": new Date() } }
  );

  return { templateId, recipientsMatched: matching.length, sentCount };
}

export async function recordNewsletterOpen(subscriptionId, templateId) {
  const sub = await NewsletterSubscription.findOne({ subscriptionId }).lean();
  if (!sub || !sub.trackingOptIn) return { recorded: false };
  await Promise.all([
    NewsletterSubscription.updateOne({ subscriptionId }, { $inc: { opensCount: 1 } }),
    NewsletterTemplate.updateOne({ templateId }, { $inc: { "stats.opens": 1 } })
  ]);
  return { recorded: true };
}

export async function recordNewsletterClick(subscriptionId, templateId, rawTargetUrl) {
  const safeUrl = sanitizeHttpUrl(rawTargetUrl);
  const target = safeUrl && safeUrl !== "#" ? safeUrl : "/";
  const sub = await NewsletterSubscription.findOne({ subscriptionId }).lean();
  if (sub?.trackingOptIn) {
    await Promise.all([
      NewsletterSubscription.updateOne({ subscriptionId }, { $inc: { clicksCount: 1 } }),
      NewsletterTemplate.updateOne({ templateId }, { $inc: { "stats.clicks": 1 } })
    ]);
  }
  return { target, recorded: Boolean(sub?.trackingOptIn) };
}
