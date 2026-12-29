import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import User from "../models/User.js";
import { analyzeArticle } from "../utils/ai.js";
import { assignClusterForArticle } from "./clusteringService.js";
import { generateArticleEmbedding } from "./embeddingService.js";
import { extractArticleIntelligence } from "./entityService.js";
import { evaluateArticleCredibility } from "./factCheckService.js";
import { detectLanguage } from "./languageService.js";
import { emitNotification } from "./eventBus.js";
import { recordAuditEvent } from "./auditService.js";
import { cacheService } from "./cacheService.js";
import { buildNoCookieEmbedUrl, extractYouTubeVideoId } from "./videoService.js";
import { sanitizeHttpUrl, sanitizeString } from "../middleware/validate.js";
import { metrics } from "../utils/metrics.js";
import { logger } from "../utils/logger.js";

let customRssFetchImpl = null;

export function setRssFetchImpl(fn) {
  customRssFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetRssService() {
  customRssFetchImpl = null;
}

export function getMaxConsecutiveFeedFailures() {
  const n = Number.parseInt(process.env.RSS_MAX_CONSECUTIVE_FAILURES || "5", 10);
  return Number.isFinite(n) && n >= 2 ? n : 5;
}

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /^0\.0\.0\.0$/,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^::1$/,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
  /\.local$/i,
  /\.internal$/i
];

export function isSafeExternalFeedUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return !BLOCKED_HOST_PATTERNS.some(rx => rx.test(parsed.hostname));
  } catch {
    return false;
  }
}

function decodeXmlEntities(text = "") {
  return String(text)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block, tag) {
  const rx = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = block.match(rx);
  return match ? decodeXmlEntities(match[1]) : "";
}

/**
 * Parse RSS 2.0 (<item>) and Atom (<entry>) XML feeds without external XML parser dependencies.
 */
export function parseFeedXml(xmlText, fallbackSource = "RSS Feed") {
  const items = [];
  const itemMatches = xmlText.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) || [];

  for (const raw of itemMatches.slice(0, 15)) {
    const title = sanitizeString(extractTag(raw, "title"), 300);
    if (!title) continue;

    let link = extractTag(raw, "link");
    if (!link) {
      const atomLink = raw.match(/<link[^>]+href=["']([^"']+)["']/i);
      link = atomLink ? atomLink[1] : "#";
    }

    const mediaDesc = extractTag(raw, "media:description");
    const description = sanitizeString(
      extractTag(raw, "description") || extractTag(raw, "summary") || mediaDesc || extractTag(raw, "content"),
      2000
    );
    const author = sanitizeString(
      extractTag(raw, "author") || extractTag(raw, "dc:creator") || fallbackSource,
      120
    );
    const pubRaw = extractTag(raw, "pubDate") || extractTag(raw, "published") || extractTag(raw, "updated");
    const publishedAt = pubRaw && !Number.isNaN(new Date(pubRaw).getTime()) ? new Date(pubRaw) : new Date();

    const safeUrl = sanitizeHttpUrl(link) || "#";
    const ytVideoId = extractYouTubeVideoId(extractTag(raw, "yt:videoId") || safeUrl);
    const ytChannelId = sanitizeString(extractTag(raw, "yt:channelId"), 40);
    const media = ytVideoId
      ? {
          type: "video",
          videoProvider: "youtube",
          videoId: ytVideoId,
          embedUrl: buildNoCookieEmbedUrl(ytVideoId),
          channelId: ytChannelId,
          transcript: sanitizeString(mediaDesc || description, 4000)
        }
      : undefined;

    items.push({
      title,
      description,
      author: author || "Staff Reporter",
      url: safeUrl,
      publishedAt,
      ...(media ? { media } : {})
    });
  }

  return items;
}

async function fetchWithRetry(url, retries = 2) {
  const fetcher = customRssFetchImpl || globalThis.fetch;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetcher(url, {
        headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 100 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

/**
 * Update per-publisher ingestion health metrics, log errors, and auto-disable feeds
 * failing N consecutive times (notifying all admin accounts).
 */
export async function recordPublisherIngestionOutcome(
  publisherId,
  {
    ok = true,
    latencyMs = 0,
    fetchedCount = 0,
    duplicateCount = 0,
    errorMessage = "",
    maxConsecutiveFailures = getMaxConsecutiveFeedFailures()
  } = {}
) {
  const pub = await Publisher.findOne({ publisherId });
  if (!pub) return null;

  const h = pub.ingestionHealth || {};
  const totalRuns = (h.totalRuns || 0) + 1;
  const successCount = (h.successCount || 0) + (ok ? 1 : 0);
  const failureCount = (h.failureCount || 0) + (ok ? 0 : 1);
  const consecutiveFailures = ok ? 0 : (h.consecutiveFailures || 0) + 1;
  const prevAvg = h.avgLatencyMs || 0;
  const avgLatencyMs = Math.round(((prevAvg * (totalRuns - 1)) + Math.max(0, latencyMs)) / totalRuns);
  const totalFetched = (h.totalFetched || 0) + Math.max(0, fetchedCount);
  const totalDuplicates = (h.totalDuplicates || 0) + Math.max(0, duplicateCount);
  const duplicateRate = totalFetched > 0 ? Number((totalDuplicates / totalFetched).toFixed(3)) : 0;

  const errorLogs = Array.isArray(h.errorLogs) ? [...h.errorLogs] : [];
  if (!ok) {
    errorLogs.unshift({
      timestamp: new Date(),
      message: String(errorMessage || "RSS sync error").slice(0, 300),
      latencyMs: Math.round(latencyMs)
    });
  }

  let autoDisabledNow = false;
  let autoDisabled = Boolean(h.autoDisabled);
  let autoDisabledAt = h.autoDisabledAt || null;

  if (!ok && consecutiveFailures >= maxConsecutiveFailures && pub.active) {
    pub.active = false;
    autoDisabled = true;
    autoDisabledNow = true;
    autoDisabledAt = new Date();
  }

  pub.ingestionHealth = {
    ...(typeof h.toObject === "function" ? h.toObject() : h),
    totalRuns,
    successCount,
    failureCount,
    consecutiveFailures,
    avgLatencyMs,
    lastLatencyMs: Math.round(latencyMs),
    totalFetched,
    totalDuplicates,
    duplicateRate,
    autoDisabled,
    autoDisabledAt,
    lastError: ok ? "" : String(errorMessage || "RSS sync error").slice(0, 300),
    lastRunAt: new Date(),
    errorLogs: errorLogs.slice(0, 20),
    reputationHistory: Array.isArray(h.reputationHistory) ? h.reputationHistory : []
  };

  await pub.save();

  if (autoDisabledNow) {
    const admins = await User.find({ role: "admin" }).select("userId").lean();
    for (const admin of admins) {
      await emitNotification({
        userId: admin.userId,
        type: "system",
        title: `RSS Feed Auto-Disabled: ${pub.name}`,
        message: `Disabled after ${consecutiveFailures} consecutive ingestion failures. Last error: ${pub.ingestionHealth.lastError}`
      }).catch(() => {});
    }
    await recordAuditEvent({
      action: "rss_feed_auto_disabled",
      actorUserId: "system",
      actorName: "RSS Scheduler",
      actorRole: "admin",
      targetType: "publisher",
      targetId: pub.publisherId,
      status: "blocked",
      diff: { consecutiveFailures, lastError: pub.ingestionHealth.lastError }
    });
    logger.warn("rss_feed_auto_disabled", {
      publisherId: pub.publisherId,
      name: pub.name,
      consecutiveFailures
    });
  }

  return { publisher: pub.toObject(), autoDisabledNow };
}

/**
 * Compile Publisher Quality Dashboard data: success rate, latency, duplicate rate,
 * error logs, consecutive failures, auto-disabled status, and reputation trend.
 */
export async function getPublisherQualityDashboard() {
  const publishers = await Publisher.find().sort({ name: 1 }).lean();
  return publishers.map(pub => {
    const h = pub.ingestionHealth || {};
    const totalRuns = h.totalRuns || 0;
    const successRatePct = totalRuns > 0
      ? Number((((h.successCount || 0) / totalRuns) * 100).toFixed(1))
      : 100;
    return {
      publisherId: pub.publisherId,
      name: pub.name,
      category: pub.category,
      language: pub.language || "en",
      rssUrl: pub.rssUrl || "",
      active: Boolean(pub.active),
      reputation: pub.reputation ?? pub.credibilityScore ?? 85,
      reputationMetrics: pub.reputationMetrics || {},
      reputationTrend: (h.reputationHistory || []).slice(-12),
      ingestion: {
        totalRuns,
        successCount: h.successCount || 0,
        failureCount: h.failureCount || 0,
        successRatePct,
        consecutiveFailures: h.consecutiveFailures || 0,
        avgLatencyMs: h.avgLatencyMs || 0,
        lastLatencyMs: h.lastLatencyMs || 0,
        totalFetched: h.totalFetched || 0,
        totalDuplicates: h.totalDuplicates || 0,
        duplicateRatePct: Number(((h.duplicateRate || 0) * 100).toFixed(1)),
        autoDisabled: Boolean(h.autoDisabled),
        autoDisabledAt: h.autoDisabledAt || null,
        lastError: h.lastError || "",
        lastRunAt: h.lastRunAt || null,
        errorLogs: (h.errorLogs || []).slice(0, 5)
      }
    };
  });
}

/**
 * Sync RSS articles from all active publishers that configure a safe rssUrl.
 */
export async function syncRssFeeds({ maxConsecutiveFailures = getMaxConsecutiveFeedFailures() } = {}) {
  const publishers = await Publisher.find({ active: true, rssUrl: { $ne: "" } }).lean();
  let inserted = 0;
  const errors = [];
  const autoDisabledFeeds = [];

  for (const pub of publishers) {
    const startMs = Date.now();
    if (!isSafeExternalFeedUrl(pub.rssUrl)) {
      const msg = "Unsafe or invalid RSS URL blocked";
      errors.push({ publisher: pub.name, error: msg });
      const outcome = await recordPublisherIngestionOutcome(pub.publisherId, {
        ok: false,
        latencyMs: Date.now() - startMs,
        errorMessage: msg,
        maxConsecutiveFailures
      });
      if (outcome?.autoDisabledNow) autoDisabledFeeds.push(pub.publisherId);
      continue;
    }

    try {
      const xml = await fetchWithRetry(pub.rssUrl, 1);
      const parsedItems = parseFeedXml(xml, pub.name);
      let duplicateCount = 0;

      for (const item of parsedItems) {
        const duplicate = await News.findOne({
          $or: [
            { title: item.title },
            ...(item.url !== "#" ? [{ url: item.url }] : [])
          ]
        }).lean();

        if (duplicate) {
          duplicateCount++;
          continue;
        }

        const newsId = `N${Date.now()}${Math.floor(Math.random() * 10000)}`;
        const analysis = analyzeArticle(item.title, item.description, {
          url: item.url,
          sourceCredibility: pub.credibilityScore
        });

        const [embedded, intelligence] = await Promise.all([
          generateArticleEmbedding({
            title: item.title,
            description: item.description,
            keywords: analysis.keywords,
            category: analysis.category
          }),
          extractArticleIntelligence({
            title: item.title,
            description: item.description,
            author: item.author,
            keywords: analysis.keywords,
            category: analysis.category
          })
        ]);

        const langInfo = detectLanguage(`${item.title} ${item.description}`);
        const detectedLang = langInfo.language || pub.language || "en";

        const cluster = await assignClusterForArticle({
          newsId,
          title: item.title,
          description: item.description,
          language: detectedLang,
          keywords: analysis.keywords,
          embedding: embedded.vector
        });

        const credibilityEval = await evaluateArticleCredibility(
          {
            newsId,
            title: item.title,
            description: item.description,
            author: item.author,
            source: pub.name,
            url: item.url,
            publishedAt: item.publishedAt,
            clusterId: cluster.clusterId,
            entities: intelligence.entities,
            keywords: analysis.keywords,
            embedding: embedded.vector
          },
          { publisherDoc: pub }
        );

        const created = await News.create({
          newsId,
          title: item.title,
          description: item.description,
          author: item.author,
          source: pub.name,
          language: detectedLang,
          publisherId: pub.publisherId,
          url: item.url,
          publishedAt: item.publishedAt,
          clusterId: cluster.clusterId,
          embedding: embedded.vector,
          embeddingModel: embedded.model,
          entities: intelligence.entities,
          topics: intelligence.topics,
          geo: intelligence.geo,
          ...(item.media ? { media: item.media } : {}),
          ...analysis,
          credibility: credibilityEval
        });

        if (created.isBreaking) {
          await emitNotification({
            type: "breaking",
            title: `Breaking: ${created.title}`,
            message: `${created.source} • ${created.summaries?.short || created.description}`,
            newsId: created.newsId
          });
        }

        inserted++;
      }

      await recordPublisherIngestionOutcome(pub.publisherId, {
        ok: true,
        latencyMs: Date.now() - startMs,
        fetchedCount: parsedItems.length,
        duplicateCount,
        maxConsecutiveFailures
      });
    } catch (err) {
      errors.push({ publisher: pub.name, error: err.message });
      const outcome = await recordPublisherIngestionOutcome(pub.publisherId, {
        ok: false,
        latencyMs: Date.now() - startMs,
        errorMessage: err.message,
        maxConsecutiveFailures
      });
      if (outcome?.autoDisabledNow) autoDisabledFeeds.push(pub.publisherId);
    }
  }

  if (inserted > 0) {
    await cacheService.invalidateTags(["feeds", "trending", "digests", "search", "news"]);
  }

  metrics.recordRssSync(inserted);
  logger.info("rss_sync_completed", { inserted, errorCount: errors.length, autoDisabledCount: autoDisabledFeeds.length });
  return { inserted, publishersChecked: publishers.length, errors, autoDisabledFeeds };
}

let schedulerTimer = null;

export function startRssScheduler(intervalMinutes = 30) {
  if (schedulerTimer) return schedulerTimer;
  const ms = Math.max(5, intervalMinutes) * 60 * 1000;
  schedulerTimer = setInterval(() => {
    syncRssFeeds().catch(err => logger.warn("rss_scheduler_error", { error: err.message }));
  }, ms);
  schedulerTimer.unref?.();
  return schedulerTimer;
}

export function stopRssScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
