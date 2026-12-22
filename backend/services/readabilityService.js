import News from "../models/News.js";
import { isSafeExternalFeedUrl } from "./rssService.js";
import { sanitizeHttpUrl } from "../middleware/validate.js";
import { logger } from "../utils/logger.js";

let customReadabilityFetchImpl = null;

export function setReadabilityFetchImpl(fn) {
  customReadabilityFetchImpl = typeof fn === "function" ? fn : null;
}

export function resetReadabilityService() {
  customReadabilityFetchImpl = null;
}

export function isSafeReadableUrl(url) {
  return isSafeExternalFeedUrl(url);
}

function decodeHtmlEntities(str = "") {
  return String(str)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec) || 32))
    .replace(/\s+/g, " ")
    .trim();
}

function resolveMaybeRelativeUrl(rawUrl, baseUrl) {
  if (!rawUrl) return "";
  try {
    const resolved = new URL(rawUrl, baseUrl).toString();
    const safe = sanitizeHttpUrl(resolved);
    return safe === "#" ? "" : safe;
  } catch {
    return "";
  }
}

function extractLeadImageFromHtml(html = "", baseUrl = "https://example.com") {
  const ogMatch =
    html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i);
  if (ogMatch?.[1]) {
    const safe = resolveMaybeRelativeUrl(ogMatch[1], baseUrl);
    if (safe) return safe;
  }

  const imgMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch?.[1]) {
    const safe = resolveMaybeRelativeUrl(imgMatch[1], baseUrl);
    if (safe) return safe;
  }
  return "";
}

function fallbackExtractHtml(html = "", url = "https://example.com") {
  const raw = String(html || "");
  const leadImage = extractLeadImageFromHtml(raw, url);

  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : "";

  const authorMatch =
    raw.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i) ||
    raw.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']author["']/i);
  const byline = authorMatch ? decodeHtmlEntities(authorMatch[1]).slice(0, 200) : "";

  // Strip non-content tags before extracting article/main/body paragraphs
  const cleaned = raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header\b[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, " ");

  const articleRegion =
    cleaned.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ||
    cleaned.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ||
    cleaned.match(/<body\b[\s\S]*?<\/body>/i)?.[0] ||
    cleaned;

  const paragraphs = [];
  const pMatches = articleRegion.match(/<(?:p|h2|h3|blockquote)\b[^>]*>([\s\S]*?)<\/(?:p|h2|h3|blockquote)>/gi) || [];
  for (const block of pMatches) {
    const text = decodeHtmlEntities(block.replace(/<[^>]+>/g, " "));
    if (text.length >= 20) {
      paragraphs.push(text);
    }
  }

  if (paragraphs.length === 0) {
    const stripped = decodeHtmlEntities(articleRegion.replace(/<[^>]+>/g, " "));
    if (stripped) paragraphs.push(stripped);
  }

  const fullText = paragraphs.join("\n\n").slice(0, 60000);
  const words = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
  const readingTimeMinutes = Math.max(1, Math.ceil(words / 200));

  return {
    title,
    byline,
    excerpt: (paragraphs[0] || "").slice(0, 320),
    text: fullText,
    paragraphs,
    leadImage,
    wordCount: words,
    readingTimeMinutes,
    extractor: "builtin-html-fallback"
  };
}

/**
 * Extract clean article text, lead image, byline, and estimated reading time from HTML
 * using @mozilla/readability + jsdom when installed, with a deterministic offline HTML fallback.
 */
export async function extractReadableFromHtml(html = "", url = "https://example.com") {
  const leadImage = extractLeadImageFromHtml(html, url);

  try {
    const [{ Readability }, { JSDOM }] = await Promise.all([
      import("@mozilla/readability"),
      import("jsdom")
    ]);
    const dom = new JSDOM(String(html || ""), { url });
    const reader = new Readability(dom.window.document);
    const parsed = reader.parse();

    if (parsed && parsed.textContent && parsed.textContent.trim().length >= 30) {
      const paragraphs = parsed.textContent
        .split(/\n+/)
        .map(line => line.replace(/\s+/g, " ").trim())
        .filter(line => line.length >= 15);
      const text = paragraphs.join("\n\n").slice(0, 60000);
      const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
      const readingTimeMinutes = Math.max(1, Math.ceil(wordCount / 200));

      return {
        title: String(parsed.title || "").trim(),
        byline: String(parsed.byline || "").trim().slice(0, 200),
        excerpt: String(parsed.excerpt || paragraphs[0] || "").trim().slice(0, 320),
        text,
        paragraphs,
        leadImage,
        wordCount,
        readingTimeMinutes,
        extractor: "mozilla-readability"
      };
    }
  } catch (err) {
    if (err?.code !== "ERR_MODULE_NOT_FOUND") {
      logger.warn("readability_parse_fallback", { error: err.message });
    }
  }

  return fallbackExtractHtml(html, url);
}

/**
 * Build structured reader paragraphs from local article fields when external fetch isn't possible.
 */
export function buildFallbackArticleFullText(article = {}) {
  const parts = [];
  const rawBody = String(article.content || "").trim();
  const rawDesc = String(article.description || "").trim();
  const detailed = String(article.summaries?.detailed || "").trim();

  if (rawBody.length >= 40) {
    parts.push(...rawBody.split(/\n+/).map(s => s.trim()).filter(Boolean));
  }
  if (rawDesc && !parts.some(p => p.includes(rawDesc.slice(0, 40)))) {
    parts.push(rawDesc);
  }
  if (detailed && !parts.some(p => p.includes(detailed.slice(0, 40)))) {
    parts.push(detailed);
  }
  if (parts.length === 0 && article.title) {
    parts.push(article.title);
  }

  const text = parts.join("\n\n").slice(0, 60000);
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
  return {
    title: article.title || "",
    byline: article.author || "Staff Reporter",
    excerpt: (parts[0] || "").slice(0, 320),
    text,
    paragraphs: parts,
    leadImage: sanitizeHttpUrl(article.imageUrl || "") === "#" ? "" : article.imageUrl || "",
    wordCount,
    readingTimeMinutes: Math.max(1, Math.ceil(wordCount / 200), article.readingTimeMinutes || 1),
    extractor: "article-local-cache"
  };
}

/**
 * Fetch clean full-text for an external URL with SSRF protection reused from rssService.js.
 */
export async function fetchReadableUrl(url, { fetchImpl = null, timeoutMs = 8000 } = {}) {
  if (!isSafeReadableUrl(url)) {
    const err = new Error("Blocked URL: SSRF protection rejected non-public or invalid target URL");
    err.status = 400;
    err.code = "SSRF_BLOCKED";
    throw err;
  }

  const fetcher = fetchImpl || customReadabilityFetchImpl || globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetcher(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "AI-NewsHub-Reader/3.8 (+https://ainewshub.local)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
      }
    });
    if (!response.ok) {
      throw new Error(`Remote article fetch failed (${response.status})`);
    }
    const html = (await response.text()).slice(0, 2_000_000);
    return await extractReadableFromHtml(html, url);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Retrieve (or extract and cache in News.fullText) clean readable content for an article.
 */
export async function getOrExtractArticleFullText(newsId, { force = false, fetchImpl = null } = {}) {
  const article = await News.findOne({ newsId }).select("-embedding");
  if (!article) return null;

  if (!force && article.fullText?.text && article.fullText.text.length >= 20) {
    return {
      newsId: article.newsId,
      title: article.title,
      source: article.source,
      author: article.author,
      publishedAt: article.publishedAt,
      category: article.category,
      credibility: article.credibility,
      bias: article.bias,
      cached: true,
      fullText: article.fullText.toObject ? article.fullText.toObject() : article.fullText
    };
  }

  let extracted = null;
  const targetUrl = String(article.url || "").trim();

  if (targetUrl && targetUrl !== "#" && isSafeReadableUrl(targetUrl)) {
    try {
      extracted = await fetchReadableUrl(targetUrl, { fetchImpl });
    } catch (err) {
      logger.warn("readability_fetch_fallback_to_local", { newsId, error: err.message });
    }
  }

  if (!extracted || !extracted.text || extracted.text.length < 30) {
    extracted = buildFallbackArticleFullText(article.toObject());
  }

  const fullTextPayload = {
    text: extracted.text,
    paragraphs: extracted.paragraphs,
    leadImage: extracted.leadImage || (sanitizeHttpUrl(article.imageUrl || "") === "#" ? "" : article.imageUrl || ""),
    byline: extracted.byline || article.author || "Staff Reporter",
    excerpt: extracted.excerpt || "",
    wordCount: extracted.wordCount,
    readingTimeMinutes: extracted.readingTimeMinutes,
    extractedAt: new Date(),
    extractor: extracted.extractor
  };

  const nextReadingTime = Math.max(fullTextPayload.readingTimeMinutes, article.readingTimeMinutes || 1);
  await News.updateOne(
    { newsId: article.newsId },
    { $set: { fullText: fullTextPayload, readingTimeMinutes: nextReadingTime } }
  );

  return {
    newsId: article.newsId,
    title: article.title,
    source: article.source,
    author: article.author,
    publishedAt: article.publishedAt,
    category: article.category,
    credibility: article.credibility,
    bias: article.bias,
    cached: false,
    fullText: fullTextPayload
  };
}
