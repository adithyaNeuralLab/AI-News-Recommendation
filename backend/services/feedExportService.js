import News from "../models/News.js";
import Collection from "../models/Collection.js";
import { escapeRegExp } from "../middleware/validate.js";

/**
 * Escape XML special characters and strip illegal XML 1.0 control characters.
 */
export function escapeXml(value = "") {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function safeItemLink(item, baseUrl) {
  const raw = String(item?.url || "").trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${baseUrl.replace(/\/$/, "")}/?newsId=${encodeURIComponent(item?.newsId || "")}`;
}

/**
 * Build a standards-compliant, well-formed RSS 2.0 XML document.
 */
export function buildRss2Feed({
  title = "AI NewsHub Feed",
  description = "Curated AI-analyzed news feed from AI NewsHub",
  link = "http://localhost:5000",
  selfUrl = "http://localhost:5000/api/v1/feeds/latest.rss",
  items = []
}) {
  const lastBuildDate = new Date().toUTCString();
  const itemsXml = (items || [])
    .map(art => {
      const itemLink = safeItemLink(art, link);
      const pubDate = new Date(art.publishedAt || art.createdAt || Date.now()).toUTCString();
      const summary = art.summaries?.medium || art.description || art.title || "";
      const cats = [art.category, ...(art.topics || [])]
        .filter(Boolean)
        .slice(0, 5)
        .map(c => `      <category>${escapeXml(c)}</category>`)
        .join("\n");
      return [
        "    <item>",
        `      <title>${escapeXml(art.title || "Untitled")}</title>`,
        `      <link>${escapeXml(itemLink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(art.newsId || itemLink)}</guid>`,
        `      <description>${escapeXml(summary)}</description>`,
        `      <author>${escapeXml(art.author || art.source || "AI NewsHub")}</author>`,
        `      <pubDate>${escapeXml(pubDate)}</pubDate>`,
        cats,
        "    </item>"
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(title)}</title>`,
    `    <link>${escapeXml(link)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <language>en</language>`,
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml"/>`,
    itemsXml,
    "  </channel>",
    "</rss>"
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Build a standards-compliant, well-formed Atom 1.0 XML document.
 */
export function buildAtomFeed({
  title = "AI NewsHub Feed",
  subtitle = "Curated AI-analyzed news feed from AI NewsHub",
  link = "http://localhost:5000",
  selfUrl = "http://localhost:5000/api/v1/feeds/latest.atom",
  items = []
}) {
  const updated = new Date(items?.[0]?.publishedAt || Date.now()).toISOString();
  const entriesXml = (items || [])
    .map(art => {
      const itemLink = safeItemLink(art, link);
      const itemUpdated = new Date(art.publishedAt || art.createdAt || Date.now()).toISOString();
      const summary = art.summaries?.medium || art.description || art.title || "";
      return [
        "  <entry>",
        `    <id>urn:ainewshub:article:${escapeXml(art.newsId || "item")}</id>`,
        `    <title>${escapeXml(art.title || "Untitled")}</title>`,
        `    <link href="${escapeXml(itemLink)}" rel="alternate"/>`,
        `    <updated>${escapeXml(itemUpdated)}</updated>`,
        `    <author><name>${escapeXml(art.author || art.source || "AI NewsHub")}</name></author>`,
        `    <summary>${escapeXml(summary)}</summary>`,
        "  </entry>"
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(selfUrl)}</id>`,
    `  <title>${escapeXml(title)}</title>`,
    `  <subtitle>${escapeXml(subtitle)}</subtitle>`,
    `  <link href="${escapeXml(selfUrl)}" rel="self" type="application/atom+xml"/>`,
    `  <link href="${escapeXml(link)}" rel="alternate" type="text/html"/>`,
    `  <updated>${escapeXml(updated)}</updated>`,
    entriesXml,
    "</feed>"
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Build a JSON Feed 1.1 compliant payload (`https://jsonfeed.org/version/1.1`).
 */
export function buildJsonFeed({
  title = "AI NewsHub Feed",
  description = "Curated AI-analyzed news feed from AI NewsHub",
  homePageUrl = "http://localhost:5000",
  feedUrl = "http://localhost:5000/api/v1/feeds/latest.json",
  items = []
}) {
  return {
    version: "https://jsonfeed.org/version/1.1",
    title,
    home_page_url: homePageUrl,
    feed_url: feedUrl,
    description,
    items: (items || []).map(art => ({
      id: art.newsId,
      url: safeItemLink(art, homePageUrl),
      title: art.title || "Untitled",
      summary: art.summaries?.medium || art.description || "",
      content_text: art.summaries?.detailed || art.description || art.title || "",
      date_published: new Date(art.publishedAt || art.createdAt || Date.now()).toISOString(),
      authors: [{ name: art.author || art.source || "AI NewsHub" }],
      tags: Array.from(new Set([art.category, ...(art.topics || [])].filter(Boolean))),
      language: art.language || "en",
      _ainewshub: {
        source: art.source,
        credibilityScore: art.credibility?.score ?? 80,
        credibilityLabel: art.credibility?.label || "Corroborated",
        sentiment: art.sentiment || "Neutral"
      }
    }))
  };
}

const PUBLIC_FILTER = {
  moderationStatus: { $ne: "removed" },
  "takedown.status": { $ne: "unpublished" }
};
const FEED_PROJECTION = "newsId title description author source category language url summaries credibility sentiment topics publishedAt createdAt";

export async function getLatestFeedArticles(limit = 25) {
  return News.find(PUBLIC_FILTER)
    .select(FEED_PROJECTION)
    .sort({ publishedAt: -1 })
    .limit(limit)
    .lean();
}

export async function getFeedArticlesByTopic(topic, limit = 25) {
  const rx = new RegExp(escapeRegExp(topic), "i");
  return News.find({
    ...PUBLIC_FILTER,
    $or: [{ topics: rx }, { category: rx }, { keywords: rx }]
  })
    .select(FEED_PROJECTION)
    .sort({ publishedAt: -1 })
    .limit(limit)
    .lean();
}

export async function getFeedArticlesByEntity(entityName, limit = 25) {
  const norm = String(entityName || "").trim().toLowerCase();
  const rx = new RegExp(escapeRegExp(entityName), "i");
  return News.find({
    ...PUBLIC_FILTER,
    $or: [{ "entities.normalized": norm }, { "entities.name": rx }]
  })
    .select(FEED_PROJECTION)
    .sort({ publishedAt: -1 })
    .limit(limit)
    .lean();
}

export async function getFeedArticlesByCollectionSlug(slug) {
  const col = await Collection.findOne({ slug: String(slug || "").trim().toLowerCase(), isPublic: true }).lean();
  if (!col) return null;

  const ids = (col.items || [])
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(i => i.newsId);
  if (!ids.length) return { collection: col, items: [] };

  const docs = await News.find({ ...PUBLIC_FILTER, newsId: { $in: ids } })
    .select(FEED_PROJECTION)
    .lean();
  const byId = new Map(docs.map(d => [d.newsId, d]));
  const ordered = ids.map(id => byId.get(id)).filter(Boolean);
  return { collection: col, items: ordered };
}
