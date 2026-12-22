import News from "../models/News.js";
import Publisher from "../models/Publisher.js";
import { analyzeArticle } from "../utils/ai.js";
import { assignClusterForArticle } from "./clusteringService.js";
import { generateArticleEmbedding } from "./embeddingService.js";
import { extractArticleIntelligence } from "./entityService.js";
import { evaluateArticleCredibility } from "./factCheckService.js";
import { detectLanguage } from "./languageService.js";
import { emitNotification } from "./eventBus.js";
import { sanitizeHttpUrl, sanitizeString } from "../middleware/validate.js";
import { metrics } from "../utils/metrics.js";
import { logger } from "../utils/logger.js";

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

    const description = sanitizeString(
      extractTag(raw, "description") || extractTag(raw, "summary") || extractTag(raw, "content"),
      2000
    );
    const author = sanitizeString(
      extractTag(raw, "author") || extractTag(raw, "dc:creator") || fallbackSource,
      120
    );
    const pubRaw = extractTag(raw, "pubDate") || extractTag(raw, "published") || extractTag(raw, "updated");
    const publishedAt = pubRaw && !Number.isNaN(new Date(pubRaw).getTime()) ? new Date(pubRaw) : new Date();

    items.push({
      title,
      description,
      author: author || "Staff Reporter",
      url: sanitizeHttpUrl(link) || "#",
      publishedAt
    });
  }

  return items;
}

async function fetchWithRetry(url, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

/**
 * Sync RSS articles from all active publishers that configure a safe rssUrl.
 */
export async function syncRssFeeds() {
  const publishers = await Publisher.find({ active: true, rssUrl: { $ne: "" } }).lean();
  let inserted = 0;
  const errors = [];

  for (const pub of publishers) {
    if (!isSafeExternalFeedUrl(pub.rssUrl)) {
      errors.push({ publisher: pub.name, error: "Unsafe or invalid RSS URL blocked" });
      continue;
    }

    try {
      const xml = await fetchWithRetry(pub.rssUrl, 1);
      const parsedItems = parseFeedXml(xml, pub.name);

      for (const item of parsedItems) {
        const duplicate = await News.findOne({
          $or: [
            { title: item.title },
            ...(item.url !== "#" ? [{ url: item.url }] : [])
          ]
        }).lean();

        if (duplicate) continue;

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
    } catch (err) {
      errors.push({ publisher: pub.name, error: err.message });
    }
  }

  metrics.recordRssSync(inserted);
  logger.info("rss_sync_completed", { inserted, errorCount: errors.length });
  return { inserted, publishersChecked: publishers.length, errors };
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
