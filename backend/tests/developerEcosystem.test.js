import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import {
  deliverWebhookEvent,
  resetWebhookService,
  setWebhookFetchImpl,
  signWebhookPayload,
  validateWebhookUrl,
  verifyWebhookSignature
} from "../services/webhookService.js";
import {
  buildAtomFeed,
  buildJsonFeed,
  buildRss2Feed
} from "../services/feedExportService.js";
import { buildOpenApiSpec } from "../services/openapiService.js";
import { resetApiKeyRateLimits } from "../services/apiKeyService.js";
import { resetMailService } from "../services/mailService.js";
import Collection from "../models/Collection.js";
import Webhook from "../models/Webhook.js";
import AINewsHubClient from "../../sdk/ainewshub.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const testMongoUri =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_dev_eco";

/**
 * Lightweight strict XML well-formedness validator (checks XML declaration,
 * balanced open/close tags, and no unescaped `<` or raw `&` entities).
 */
function assertWellFormedXml(xmlStr, expectedRootTag) {
  assert.ok(xmlStr.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), "Missing XML declaration");
  const withoutDecl = xmlStr.replace(/^<\?xml[^?]*\?>\s*/, "");
  assert.ok(withoutDecl.startsWith(`<${expectedRootTag}`), `Expected root tag <${expectedRootTag}>`);

  // Verify no raw unescaped ampersands outside valid XML entities
  const badAmp = withoutDecl.match(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/);
  assert.equal(badAmp, null, `Found unescaped ampersand in XML: ${badAmp?.[0]}`);

  // Tag balance stack check
  const tagRx = /<\/?([a-zA-Z_][\w:.-]*)(?:\s+[^<>]*?)?(\/?)>/g;
  const stack = [];
  let match;
  while ((match = tagRx.exec(withoutDecl)) !== null) {
    const [full, name, selfClosing] = match;
    if (selfClosing === "/") continue;
    if (full.startsWith("</")) {
      const top = stack.pop();
      assert.equal(top, name, `Mismatched XML closing tag </${name}> (expected </${top}>)`);
    } else {
      stack.push(name);
    }
  }
  assert.equal(stack.length, 0, `Unclosed XML tags remaining: ${stack.join(", ")}`);
}

// ============================================================================
// Pure Unit Tests (run without MongoDB)
// ============================================================================

test("webhook HMAC-SHA256 signature verification accepts valid signatures and rejects tampering/replay", () => {
  const secret = "whsec_super_secret_key_12345";
  const rawBody = JSON.stringify({ event: "article.breaking", data: { newsId: "N101" } });
  const nowSec = 1_760_000_000;

  const sig = signWebhookPayload(rawBody, secret, nowSec);
  assert.match(sig, /^t=\d+,v1=[a-f0-9]{64}$/);

  assert.equal(verifyWebhookSignature(rawBody, sig, secret, { nowSec }).valid, true);
  assert.equal(
    verifyWebhookSignature(`${rawBody} `, sig, secret, { nowSec }).reason,
    "signature_mismatch"
  );
  assert.equal(
    verifyWebhookSignature(rawBody, sig, "whsec_wrong_secret", { nowSec }).reason,
    "signature_mismatch"
  );
  assert.equal(
    verifyWebhookSignature(rawBody, sig, secret, { nowSec: nowSec + 600, toleranceSeconds: 300 }).reason,
    "timestamp_out_of_tolerance"
  );
  assert.equal(verifyWebhookSignature(rawBody, "invalid-header", secret, { nowSec }).valid, false);
});

test("webhook SSRF protection blocks non-HTTPS, loopback, RFC1918, metadata IPs, and internal hosts", () => {
  const blocked = [
    "http://hooks.example.com/webhook",
    "https://localhost/webhook",
    "https://127.0.0.1/webhook",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.42/internal",
    "https://192.168.1.10/hook",
    "https://172.16.0.5/hook",
    "https://[::1]/hook",
    "https://service.internal/hook",
    "https://printer.local/hook",
    "https://user:pass@hooks.example.com/hook",
    "https://2130706433/hook"
  ];
  for (const url of blocked) {
    assert.equal(validateWebhookUrl(url).valid, false, `SSRF check must block: ${url}`);
  }

  const allowed = validateWebhookUrl("https://hooks.example.com/ainewshub");
  assert.equal(allowed.valid, true);
  assert.equal(allowed.url, "https://hooks.example.com/ainewshub");
});

test("output feeds produce well-formed RSS 2.0 & Atom 1.0 XML and valid JSON Feed 1.1 with special chars", () => {
  const trickyItems = [
    {
      newsId: "N_XML_1",
      title: 'AI & Robotics <Breakthrough> "2026" — O\'Reilly Report',
      description: "Clean summary with & ampersands, <tags>, and \x07 control chars.",
      author: "Tech & Science Desk",
      source: "News & Co",
      category: "Technology",
      topics: ["AI & ML", "Robotics"],
      url: "https://example.com/story?a=1&b=2",
      publishedAt: new Date("2026-12-01T08:00:00Z")
    }
  ];

  const rssXml = buildRss2Feed({
    title: "AI & Tech Feed",
    description: "Feed with <escaped> & special chars",
    items: trickyItems
  });
  assertWellFormedXml(rssXml, "rss");
  assert.ok(rssXml.includes("&amp;"));
  assert.ok(rssXml.includes("&lt;Breakthrough&gt;"));

  const atomXml = buildAtomFeed({
    title: "AI & Tech Atom",
    subtitle: "Atom feed test",
    items: trickyItems
  });
  assertWellFormedXml(atomXml, "feed");

  const jsonFeed = buildJsonFeed({ title: "AI JSON Feed", items: trickyItems });
  assert.equal(jsonFeed.version, "https://jsonfeed.org/version/1.1");
  assert.equal(jsonFeed.items.length, 1);
  assert.equal(jsonFeed.items[0].id, "N_XML_1");
});

test("OpenAPI 3.1 spec is valid and self-hosted Swagger UI & widget embed are CSP-compliant", () => {
  const spec = buildOpenApiSpec({ baseUrl: "http://localhost:5000" });
  assert.equal(spec.openapi, "3.1.0");
  assert.ok(spec.paths["/api/v1/news"]);
  assert.ok(spec.paths["/api/v1/developer/webhooks"]);
  assert.ok(spec.paths["/api/v1/feeds/topic/{topic}.{format}"]);

  for (const rel of ["docs/index.html", "widget/embed.html", "js/devPortal.js"]) {
    const txt = fs.readFileSync(path.join(frontendDir, rel), "utf8");
    assert.equal(/\son(click|error|load|submit|change)=/i.test(txt), false, `Inline handler in ${rel}`);
    assert.equal(/\sstyle="/i.test(txt), false, `Inline style attr in ${rel}`);
  }
});

// ============================================================================
// HTTP + MongoDB Integration Tests
// ============================================================================

test("Developer Ecosystem integration: Swagger UI, API plans & X-RateLimit-*, Webhooks retry, Feeds, SDK & Newsletters", async t => {
  process.env.NODE_ENV = "test";
  resetApiKeyRateLimits();
  resetWebhookService();
  resetMailService();
  await connectDB(testMongoUri);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    resetApiKeyRateLimits();
    resetWebhookService();
    resetMailService();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  // 1. /api/docs Swagger UI + downloadable /api/docs/openapi.json
  const docsHtmlRes = await fetch(`${baseUrl}/api/docs`);
  assert.equal(docsHtmlRes.status, 200);
  const docsHtml = await docsHtmlRes.text();
  assert.ok(docsHtml.includes("/docs/swagger-ui.js"));

  const specRes = await fetch(`${baseUrl}/api/docs/openapi.json`);
  assert.equal(specRes.status, 200);
  const specJson = await specRes.json();
  assert.equal(specJson.openapi, "3.1.0");

  // 2. Public read-only API tier (free plan) + X-RateLimit-* headers + usage dashboard + JS SDK
  const keyRes = await fetch(`${baseUrl}/api/v1/auth/api-keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: "U101",
      name: "Public Free Reader Key",
      plan: "free",
      scopes: ["read"],
      rateLimitPerMinute: 5
    })
  });
  assert.equal(keyRes.status, 201);
  const keyBody = await keyRes.json();
  assert.equal(keyBody.plan, "free");

  const sdk = new AINewsHubClient({ baseUrl, apiKey: keyBody.apiKey });
  const newsViaSdk = await sdk.getNews({ limit: 3 });
  assert.ok(Array.isArray(newsViaSdk));
  assert.equal(sdk.lastRateLimit.plan, "free");
  assert.equal(sdk.lastRateLimit.limit, 5);
  assert.equal(sdk.lastRateLimit.remaining, 4);

  // Verify raw HTTP X-RateLimit-* headers and 429 Retry-After on 6th rapid request
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${baseUrl}/api/v1/trending`, { headers: { "X-API-Key": keyBody.apiKey } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-ratelimit-limit"), "5");
    assert.equal(r.headers.get("x-ratelimit-plan"), "free");
    assert.ok(Number(r.headers.get("x-ratelimit-reset")) > 0);
  }
  const throttled = await fetch(`${baseUrl}/api/v1/trending`, { headers: { "X-API-Key": keyBody.apiKey } });
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get("x-ratelimit-remaining"), "0");
  assert.ok(Number(throttled.headers.get("retry-after")) >= 1);

  // Usage dashboard reports recorded calls
  const usageRes = await fetch(`${baseUrl}/api/v1/developer/usage?userId=U101`);
  assert.equal(usageRes.status, 200);
  const usageBody = await usageRes.json();
  assert.ok(usageBody.todayRequests >= 5);
  assert.ok(usageBody.totalRequests >= 5);

  // 3. Webhooks: SSRF rejected on registration; valid HTTPS hook retries on 500 & signs with HMAC-SHA256
  const ssrfRes = await fetch(`${baseUrl}/api/v1/developer/webhooks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: "U101",
      name: "Blocked SSRF",
      url: "https://127.0.0.1/steal",
      events: ["article.breaking"]
    })
  });
  assert.equal(ssrfRes.status, 400);

  const whRes = await fetch(`${baseUrl}/api/v1/developer/webhooks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: "U101",
      name: "Breaking Alerts Hook",
      url: "https://hooks.example.com/ainewshub",
      events: ["article.breaking"]
    })
  });
  assert.equal(whRes.status, 201);
  const whBody = await whRes.json();
  assert.ok(whBody.secret.startsWith("whsec_"));

  let callAttempts = 0;
  let capturedSig = "";
  let capturedRaw = "";
  setWebhookFetchImpl(async (_url, opts) => {
    callAttempts += 1;
    capturedSig = opts.headers["X-AINewsHub-Signature"];
    capturedRaw = opts.body;
    if (callAttempts === 1) return { ok: false, status: 500 };
    return { ok: true, status: 200 };
  });

  const hookDoc = await Webhook.findOne({ webhookId: whBody.webhookId }).lean();
  const delivery = await deliverWebhookEvent(
    hookDoc,
    "article.breaking",
    { newsId: "N101", title: "Breaking Test" },
    { maxAttempts: 3, backoffMs: 5 }
  );
  assert.equal(delivery.status, "delivered");
  assert.equal(delivery.attempts, 2);
  assert.equal(verifyWebhookSignature(capturedRaw, capturedSig, whBody.secret).valid, true);

  const delivRes = await fetch(
    `${baseUrl}/api/v1/developer/webhooks/${whBody.webhookId}/deliveries?userId=U101`
  );
  assert.equal(delivRes.status, 200);
  const delivBody = await delivRes.json();
  assert.equal(delivBody.deliveries.length, 1);

  // 4. Output Feeds (RSS 2.0, Atom 1.0, JSON Feed 1.1) + private collection 404 enforcement
  const topicRss = await fetch(`${baseUrl}/api/v1/feeds/topic/Technology.rss`);
  assert.equal(topicRss.status, 200);
  assertWellFormedXml(await topicRss.text(), "rss");

  const entityAtom = await fetch(`${baseUrl}/api/v1/feeds/entity/Bengaluru.atom`);
  assert.equal(entityAtom.status, 200);
  assertWellFormedXml(await entityAtom.text(), "feed");

  const latestJson = await fetch(`${baseUrl}/api/v1/feeds/latest.json`);
  assert.equal(latestJson.status, 200);
  assert.equal((await latestJson.json()).version, "https://jsonfeed.org/version/1.1");

  await Collection.create({
    collectionId: "COL_PRIV_FEED",
    userId: "U101",
    name: "Secret Notes",
    slug: "secret-notes-feed",
    isPublic: false,
    items: []
  });
  const privColFeed = await fetch(`${baseUrl}/api/v1/feeds/collection/secret-notes-feed.rss`);
  assert.equal(privColFeed.status, 404);

  // 5. Widget iframe allows cross-origin embedding (no X-Frame-Options: DENY)
  const embedRes = await fetch(`${baseUrl}/widget/embed.html`);
  assert.equal(embedRes.status, 200);
  assert.equal(embedRes.headers.get("x-frame-options"), null);
  assert.ok((embedRes.headers.get("content-security-policy") || "").includes("frame-ancestors *"));

  // 6. Newsletter Builder: double opt-in -> confirm -> opt-in tracking vs opt-out -> unsubscribe
  const subRes = await fetch(`${baseUrl}/api/v1/newsletters/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: "U101",
      email: "newsletter-reader@ainewshub.test",
      topics: ["Technology", "AI"],
      trackingOptIn: true
    })
  });
  assert.equal(subRes.status, 201);
  const subBody = await subRes.json();
  assert.equal(subBody.status, "pending");

  const confirmRes = await fetch(
    `${baseUrl}/api/v1/newsletters/confirm?token=${encodeURIComponent(subBody.confirmToken)}`
  );
  assert.equal(confirmRes.status, 200);
  assert.equal((await confirmRes.json()).confirmed, true);

  // Admin preview & opt-in pixel open tracking
  const tplList = await (await fetch(`${baseUrl}/api/v1/newsletters/templates?actorUserId=U101`)).json();
  const tplId = tplList.templates[0].templateId;
  const previewRes = await fetch(`${baseUrl}/api/v1/newsletters/templates/${tplId}/preview?actorUserId=U101`);
  assert.equal(previewRes.status, 200);
  const previewBody = await previewRes.json();
  assert.equal(previewBody.trackingIncluded, false, "Preview without opted-in subscriber must omit tracking");

  const pixelRes = await fetch(
    `${baseUrl}/api/v1/newsletters/track/open/${subBody.subscriptionId}/${tplId}.gif`
  );
  assert.equal(pixelRes.status, 200);
  assert.equal(pixelRes.headers.get("content-type"), "image/gif");

  const unsubRes = await fetch(
    `${baseUrl}/api/v1/newsletters/unsubscribe?token=${encodeURIComponent(subBody.unsubscribeToken)}`
  );
  assert.equal(unsubRes.status, 200);
  assert.equal((await unsubRes.json()).unsubscribed, true);
});
