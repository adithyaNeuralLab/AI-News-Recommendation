import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { createApp } from "../app.js";
import { analyzeArticle } from "../utils/ai.js";
import { parseFeedXml } from "../services/rssService.js";
import { computeArticleSimilarity } from "../services/clusteringService.js";
import { translateArticlePayload } from "../services/translationService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI = process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_ecosystem";

let server;
let baseUrl;

test.before(async () => {
  await connectDB(TEST_DB_URI);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
  await disconnectDB();
});

test("AI analyzer produces multi-length summaries, credibility, bias, and emotion", () => {
  const analysis = analyzeArticle(
    "YOU WON'T BELIEVE THIS MIRACLE CURE!!!",
    "This outrageous secret they hide clearly proves everything.",
    { url: "#", sourceCredibility: 55 }
  );

  assert.ok(analysis.summaries.short.length > 0);
  assert.ok(analysis.summaries.detailed.length >= analysis.summaries.short.length);
  assert.ok(analysis.credibility.score < 50);
  assert.equal(analysis.credibility.label, "Low Credibility");
  assert.ok(analysis.bias.score >= 30);
});

test("Translation service supports Kannada and Hindi regional languages", async () => {
  const kn = await translateArticlePayload(
    { title: "Artificial Intelligence Technology Summary", summary: "New research news.", category: "Technology" },
    "kn"
  );
  assert.equal(kn.language, "kn");
  assert.ok(kn.title.includes("ಕನ್ನಡ"));

  const hi = await translateArticlePayload(
    { title: "India Cricket News", summary: "Sports market summary.", category: "Sports" },
    "hi"
  );
  assert.equal(hi.language, "hi");
  assert.ok(hi.title.includes("हिन्दी"));
});

test("RSS parser and article similarity clustering handle XML and near-duplicates", () => {
  const sampleXml = `
    <rss version="2.0"><channel>
      <item>
        <title>NASA Launches New Exoplanet Telescope</title>
        <link>https://science.nasa.gov/exoplanet</link>
        <description>Astronomers study distant atmospheres.</description>
        <pubDate>Sun, 06 Dec 2026 10:00:00 GMT</pubDate>
      </item>
    </channel></rss>`;
  const items = parseFeedXml(sampleXml, "NASA");
  assert.equal(items.length, 1);
  assert.equal(items[0].url, "https://science.nasa.gov/exoplanet");

  const sim = computeArticleSimilarity(
    { title: "Open Weight AI Models Accelerate Automation", description: "Enterprise teams adopt AI", keywords: ["AI", "Software"] },
    { title: "Enterprise AI Models Accelerate Software Automation", description: "Teams adopt open weight AI", keywords: ["AI", "Business"] }
  );
  assert.ok(sim >= 0.28);
});

test("v1 API: Assistant Q&A, Daily Digest, Comparison, Publishers, Feedback & Sync", async () => {
  const digestRes = await fetch(`${baseUrl}/api/v1/assistant/digest/U101?period=morning`);
  assert.equal(digestRes.status, 200);
  const digest = await digestRes.json();
  assert.equal(digest.period, "morning");
  assert.ok(digest.items.length > 0);

  const chatRes = await fetch(`${baseUrl}/api/v1/assistant/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question: "Compare sources and check credibility", newsId: "N101", userId: "U101" })
  });
  assert.equal(chatRes.status, 200);
  const chat = await chatRes.json();
  assert.ok(chat.answer.length > 10);

  const cmpRes = await fetch(`${baseUrl}/api/v1/assistant/compare?clusterId=CL-AI-ENTERPRISE`);
  assert.equal(cmpRes.status, 200);
  const cmp = await cmpRes.json();
  assert.ok(cmp.coverageCount >= 2);
  assert.ok(cmp.timeline.length >= 2);

  const pubRes = await fetch(`${baseUrl}/api/v1/publishers/PUB-TECH/follow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: "U102" })
  });
  assert.equal(pubRes.status, 200);

  const fbRes = await fetch(`${baseUrl}/api/v1/social/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: "U102", newsId: "N101", feedbackType: "relevant" })
  });
  assert.equal(fbRes.status, 201);

  const syncRes = await fetch(`${baseUrl}/api/v1/sync/U101`);
  assert.equal(syncRes.status, 200);
  const snap = await syncRes.json();
  assert.ok(Array.isArray(snap.bookmarkNewsIds));
});

test("Auth lifecycle, RBAC guard, Social Comments, Monitoring & GDPR Export/Delete", async () => {
  const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Kavya",
      email: "kavya@example.com",
      password: "StrongPassword123"
    })
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  const setCookies = typeof regRes.headers.getSetCookie === "function"
    ? regRes.headers.getSetCookie()
    : [regRes.headers.get("set-cookie") || ""];
  const cookieHeader = setCookies.map(c => c.split(";")[0]).filter(Boolean).join("; ");
  assert.ok(cookieHeader);

  const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: cookieHeader } });
  const me = await meRes.json();
  assert.equal(me.authenticated, true);
  assert.equal(me.user.userId, regBody.user.userId);

  // Reader role blocked from admin overview
  const blockedAdmin = await fetch(`${baseUrl}/api/v1/admin/overview`, { headers: { Cookie: cookieHeader } });
  assert.equal(blockedAdmin.status, 403);

  // Admin profile U101 allowed
  const okAdmin = await fetch(`${baseUrl}/api/v1/admin/overview?actorUserId=U101`);
  assert.equal(okAdmin.status, 200);

  // Comment + React + Report
  const cmtRes = await fetch(`${baseUrl}/api/v1/social/comments/N101`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: regBody.user.userId, body: "Great analysis!" })
  });
  assert.equal(cmtRes.status, 201);
  const cmt = await cmtRes.json();

  const reactRes = await fetch(`${baseUrl}/api/v1/social/comments/${cmt.commentId}/react`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reaction: "insightful" })
  });
  assert.equal(reactRes.status, 200);

  const exportRes = await fetch(`${baseUrl}/api/v1/auth/export`, { headers: { Cookie: cookieHeader } });
  assert.equal(exportRes.status, 200);
  const exported = await exportRes.json();
  assert.equal(exported.user.email, "kavya@example.com");

  const delRes = await fetch(`${baseUrl}/api/v1/auth/account`, {
    method: "DELETE",
    headers: {
      Cookie: cookieHeader,
      "X-CSRF-Token": regBody.csrfToken || ""
    }
  });
  assert.equal(delRes.status, 200);

  const metricsRes = await fetch(`${baseUrl}/api/v1/monitoring/metrics`);
  assert.equal(metricsRes.status, 200);
  const metrics = await metricsRes.json();
  assert.ok(metrics.totalRequests > 0);
});
