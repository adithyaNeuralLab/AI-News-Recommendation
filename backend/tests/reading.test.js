import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import News from "../models/News.js";
import {
  extractReadableFromHtml,
  fetchReadableUrl,
  isSafeReadableUrl,
  resetReadabilityService,
  setReadabilityFetchImpl
} from "../services/readabilityService.js";
import {
  buildCollectionMarkdown,
  buildCollectionPdf
} from "../services/exportService.js";
import {
  resetEmbeddingProvider,
  setLocalPipelineLoader
} from "../services/embeddingService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_reading";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Readability extractor parses clean article paragraphs, lead image, byline, and reading time from HTML fixture", async () => {
  const htmlFixture = `<!DOCTYPE html>
  <html lang="en">
  <head>
    <title>Bengaluru Unveils Autonomous Solar Microgrids</title>
    <meta name="author" content="Dr. Meera Nair">
    <meta property="og:image" content="https://cdn.example.org/images/solar-microgrid.jpg">
    <style>body { color: red; }</style>
    <script>window.__malicious = true;</script>
  </head>
  <body>
    <nav><a href="/">Home</a><a href="/about">About</a></nav>
    <article>
      <h1>Bengaluru Unveils Autonomous Solar Microgrids</h1>
      <p>Clean energy engineers in Bengaluru launched a network of autonomous solar microgrids powered by sodium-ion battery storage across twelve urban wards.</p>
      <p>Independent researchers measured a thirty-five percent reduction in peak grid storage costs while maintaining uninterrupted power during monsoon storms.</p>
      <p>Municipal planners confirmed that open telemetry dashboards will publish hourly efficiency metrics for public auditing and academic verification.</p>
    </article>
    <footer>Copyright 2026 Example News</footer>
  </body>
  </html>`;

  const parsed = await extractReadableFromHtml(htmlFixture, "https://news.example.org/energy/microgrid");
  assert.ok(parsed.text.includes("autonomous solar microgrids"));
  assert.ok(parsed.text.includes("thirty-five percent reduction"));
  assert.equal(parsed.text.includes("__malicious"), false, "Script tags must be stripped");
  assert.equal(parsed.leadImage, "https://cdn.example.org/images/solar-microgrid.jpg");
  assert.ok(parsed.wordCount >= 40);
  assert.ok(parsed.readingTimeMinutes >= 1);
  assert.ok(parsed.paragraphs.length >= 2);
});

test("Readability SSRF protection blocks localhost, private IPs, metadata IPs, and non-HTTP schemes", async () => {
  const blockedUrls = [
    "http://127.0.0.1:5000/api/v1/health",
    "http://localhost:8080/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/internal",
    "http://192.168.1.1/config",
    "http://172.16.0.10/secret",
    "http://[::1]/loopback",
    "file:///etc/passwd",
    "javascript:alert(1)"
  ];

  for (const url of blockedUrls) {
    assert.equal(isSafeReadableUrl(url), false, `SSRF guard must block: ${url}`);
    await assert.rejects(
      () => fetchReadableUrl(url),
      err => err.code === "SSRF_BLOCKED",
      `fetchReadableUrl must reject blocked URL: ${url}`
    );
  }

  assert.equal(isSafeReadableUrl("https://news.example.org/article/123"), true);
});

test("Collection Markdown and PDF exporters generate valid structured outputs", () => {
  const collection = {
    name: "Weekend AI Briefings",
    description: "Curated deep dives on open weights and energy.",
    slug: "weekend-ai",
    isPublic: true
  };
  const articles = [
    {
      newsId: "N101",
      title: "Open-Weight AI Models Cut Inference Costs",
      source: "Tech Chronicle",
      category: "Technology",
      readingTimeMinutes: 4,
      url: "https://tech.example.org/ai",
      summaries: { medium: "Quantized models run efficiently on edge servers." }
    }
  ];
  const annotations = [
    {
      newsId: "N101",
      quote: "Quantized models run efficiently on edge servers.",
      note: "Key takeaway for local deployment.",
      color: "green"
    }
  ];

  const md = buildCollectionMarkdown(collection, articles, annotations);
  assert.ok(md.includes("# Weekend AI Briefings"));
  assert.ok(md.includes("Open-Weight AI Models Cut Inference Costs"));
  assert.ok(md.includes("Key takeaway for local deployment."));

  const pdfBuf = buildCollectionPdf(collection, articles, annotations);
  assert.ok(Buffer.isBuffer(pdfBuf));
  const pdfStr = pdfBuf.toString("utf8");
  assert.ok(pdfStr.startsWith("%PDF-1.4"), "PDF export must start with %PDF-1.4 header");
  assert.ok(pdfStr.includes("%%EOF"), "PDF export must end with %%EOF trailer");
  assert.ok(pdfStr.includes("Weekend AI Briefings"));
});

// ---------------------------------------------------------------------------
// Integration Tests (Express + MongoDB)
// ---------------------------------------------------------------------------

describe("Premium Reading Experience Integration Suite", () => {
  let server;
  let baseUrl;

  before(async () => {
    resetEmbeddingProvider();
    resetReadabilityService();
    setLocalPipelineLoader(async () => {
      throw new Error("Offline deterministic embedding mode for test suite");
    });

    setReadabilityFetchImpl(async () => ({
      ok: true,
      async text() {
        return `<html><head><meta property="og:image" content="https://cdn.example.org/lead.png"></head>
        <body><article><p>Extracted full-text paragraph from mocked remote article with clean readability formatting and verified details.</p>
        <p>Second detailed paragraph providing deep analytical context for distraction-free reader mode testing.</p></article></body></html>`;
      }
    }));

    await connectDB(TEST_DB_URI);
    await resetAndSeed();

    const app = createApp({ frontendDir, nodeEnv: "test", clientUrl: "http://127.0.0.1" });
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    resetEmbeddingProvider();
    resetReadabilityService();
    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("GET /api/v1/reading/articles/:newsId/fulltext extracts and caches clean text in News.fullText", async () => {
    const firstRes = await fetch(`${baseUrl}/api/v1/reading/articles/N101/fulltext`);
    assert.equal(firstRes.status, 200);
    const first = await firstRes.json();
    assert.equal(first.cached, false);
    assert.ok(first.fullText.text.length >= 30);
    assert.ok(first.fullText.readingTimeMinutes >= 1);

    const stored = await News.findOne({ newsId: "N101" }).select("fullText").lean();
    assert.ok(stored.fullText?.text?.length >= 30);

    const secondRes = await fetch(`${baseUrl}/api/v1/reading/articles/N101/fulltext`);
    assert.equal(secondRes.status, 200);
    const second = await secondRes.json();
    assert.equal(second.cached, true);
    assert.equal(second.fullText.text, first.fullText.text);
  });

  test("Annotations validate input, enforce strict user ownership (403), and sync across devices", async () => {
    // Reject empty quote
    const badQuote = await fetch(`${baseUrl}/api/v1/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U101", newsId: "N101", quote: "", color: "yellow" })
    });
    assert.equal(badQuote.status, 400);

    // Reject invalid highlight color
    const badColor = await fetch(`${baseUrl}/api/v1/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U101", newsId: "N101", quote: "Key finding", color: "neon-orange" })
    });
    assert.equal(badColor.status, 400);

    // Owner U101 creates annotation
    const createRes = await fetch(`${baseUrl}/api/v1/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "U101",
        newsId: "N101",
        quote: "Quantized inference reduces enterprise cloud bills.",
        note: "Bookmark for architecture review",
        color: "blue",
        range: { startOffset: 0, endOffset: 50, paragraphIndex: 0 }
      })
    });
    assert.equal(createRes.status, 201);
    const ann = await createRes.json();
    assert.equal(ann.userId, "U101");
    assert.equal(ann.color, "blue");

    // Different user U102 CANNOT edit or delete U101's annotation (strict 403)
    const hijackEdit = await fetch(`${baseUrl}/api/v1/annotations/${encodeURIComponent(ann.annotationId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U102", note: "Tampered note" })
    });
    assert.equal(hijackEdit.status, 403);

    const hijackDelete = await fetch(
      `${baseUrl}/api/v1/annotations/${encodeURIComponent(ann.annotationId)}?userId=U102`,
      { method: "DELETE" }
    );
    assert.equal(hijackDelete.status, 403);

    // Owner U101 can update note & color
    const ownEdit = await fetch(`${baseUrl}/api/v1/annotations/${encodeURIComponent(ann.annotationId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U101", note: "Updated owner note", color: "green" })
    });
    assert.equal(ownEdit.status, 200);
    const updated = await ownEdit.json();
    assert.equal(updated.note, "Updated owner note");
    assert.equal(updated.color, "green");

    // Sync snapshot includes annotations across devices
    const syncRes = await fetch(`${baseUrl}/api/v1/sync/U101`);
    assert.equal(syncRes.status, 200);
    const snap = await syncRes.json();
    assert.ok(snap.annotations.some(a => a.annotationId === ann.annotationId));

    // Export highlights as Markdown & PDF
    const mdRes = await fetch(`${baseUrl}/api/v1/annotations/U101/export?format=md`);
    assert.equal(mdRes.status, 200);
    assert.ok((await mdRes.text()).includes("Updated owner note"));

    const pdfRes = await fetch(`${baseUrl}/api/v1/annotations/U101/export?format=pdf`);
    assert.equal(pdfRes.status, 200);
    assert.ok((await pdfRes.text()).startsWith("%PDF-1.4"));

    // Owner deletes annotation
    const delRes = await fetch(
      `${baseUrl}/api/v1/annotations/${encodeURIComponent(ann.annotationId)}?userId=U101`,
      { method: "DELETE" }
    );
    assert.equal(delRes.status, 200);
  });

  test("Collections enforce public/private slug privacy, drag-and-drop reorder, read-later queue & shareable card SVG", async () => {
    // Create private collection with 3 stories
    const createRes = await fetch(`${baseUrl}/api/v1/collections`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "U101",
        name: "Private Research Folder",
        description: "Internal notes",
        slug: "private-research-test",
        isPublic: false,
        newsIds: ["N101", "N102", "N103"]
      })
    });
    assert.equal(createRes.status, 201);
    const col = await createRes.json();
    assert.equal(col.isPublic, false);

    // Private collection MUST return 404 on public slug endpoint
    const privSlugRes = await fetch(`${baseUrl}/api/v1/collections/public/${encodeURIComponent(col.slug)}`);
    assert.equal(privSlugRes.status, 404);

    // Non-owner U102 MUST receive 403 trying to export private collection
    const privExport = await fetch(
      `${baseUrl}/api/v1/collections/${encodeURIComponent(col.collectionId)}/export?format=md&userId=U102`
    );
    assert.equal(privExport.status, 403);

    // Reorder items via drag-and-drop endpoint
    const reorderRes = await fetch(`${baseUrl}/api/v1/collections/${encodeURIComponent(col.collectionId)}/reorder`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U101", orderedNewsIds: ["N103", "N101", "N102"] })
    });
    assert.equal(reorderRes.status, 200);

    // Make collection public -> public slug now succeeds without leaking userId/email
    const pubToggle = await fetch(`${baseUrl}/api/v1/collections/${encodeURIComponent(col.collectionId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "U101", isPublic: true })
    });
    assert.equal(pubToggle.status, 200);

    const pubRes = await fetch(`${baseUrl}/api/v1/collections/public/${encodeURIComponent(col.slug)}`);
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.isPublic, true);
    assert.equal(pubData.userId, undefined, "Public slug must not expose private userId");
    assert.deepEqual(
      pubData.articles.map(a => a.newsId),
      ["N103", "N101", "N102"],
      "Public collection must preserve drag-and-drop item order"
    );

    // Export collection as PDF
    const colPdfRes = await fetch(
      `${baseUrl}/api/v1/collections/${encodeURIComponent(col.collectionId)}/export?format=pdf&userId=U101`
    );
    assert.equal(colPdfRes.status, 200);
    assert.ok((await colPdfRes.text()).startsWith("%PDF-1.4"));

    // Read-later queue returns total reading time summary
    const queueRes = await fetch(`${baseUrl}/api/v1/reading/queue/U101?includeRead=true`);
    assert.equal(queueRes.status, 200);
    const queue = await queueRes.json();
    assert.ok(queue.summaryText.startsWith("You have "));
    assert.ok(typeof queue.totalReadingMinutes === "number");

    // Shareable summary card SVG endpoint
    const svgRes = await fetch(`${baseUrl}/api/v1/reading/articles/N101/share-card.svg`);
    assert.equal(svgRes.status, 200);
    const svgText = await svgRes.text();
    assert.ok(svgText.includes("<svg") && svgText.includes("Credibility:"));
  });
});
