import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import zlib from "zlib";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import {
  LruCache,
  cacheService,
  resetCacheService,
  setRedisCacheClient
} from "../services/cacheService.js";
import {
  LocalJobQueue,
  enqueueJob,
  getQueuesStatus,
  registerQueueProcessor,
  resetQueueService,
  retryDeadLetterQueue
} from "../services/queueService.js";
import {
  broadcastEvent,
  getEventBusStatus,
  handlePubSubEnvelope,
  setEventBusPubSubAdapter
} from "../services/eventBus.js";
import {
  buildKeysetFilter,
  decodeCursor,
  encodeCursor,
  finalizeCursorPage
} from "../utils/pagination.js";
import {
  computeWeakEtag,
  negotiateEncoding,
  setStaticCacheHeaders
} from "../middleware/httpOptimize.js";
import Comment from "../models/Comment.js";
import News from "../models/News.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const testMongoUri =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_scaling";

// ============================================================================
// Pure Unit Tests (run without MongoDB or Redis)
// ============================================================================

test("LruCache enforces maxEntries eviction, TTL expiry, and tag-based invalidation", () => {
  const lru = new LruCache({ maxEntries: 10, defaultTtlSeconds: 60 });
  const t0 = 1_750_000_000_000;

  for (let i = 0; i < 10; i++) {
    lru.set(`k${i}`, { idx: i }, { ttlSeconds: 60, tags: [i % 2 === 0 ? "even" : "odd", "all"], nowMs: t0 });
  }
  // Access k0 so k1 becomes the least-recently-used key
  assert.deepEqual(lru.get("k0", t0 + 1000), { idx: 0 });
  // Inserting 11th key evicts k1 (not k0)
  lru.set("k10", { idx: 10 }, { ttlSeconds: 5, tags: ["temp"], nowMs: t0 + 1000 });
  assert.equal(lru.get("k1", t0 + 1000), undefined);
  assert.deepEqual(lru.get("k0", t0 + 1000), { idx: 0 });

  // TTL expiration
  assert.equal(lru.get("k10", t0 + 7000), undefined);

  // Tag invalidation wipes only 'even' keys
  const removed = lru.invalidateTag("even");
  assert.equal(removed, 5);
  assert.equal(lru.get("k0", t0 + 2000), undefined);
  assert.deepEqual(lru.get("k3", t0 + 2000), { idx: 3 });
});

test("cacheService falls back gracefully from broken Redis to in-memory LRU and supports tag invalidation", async () => {
  resetCacheService();
  // Simulate a Redis client whose operations fail -> must transparently fall back to LRU
  setRedisCacheClient({
    get: async () => {
      throw new Error("Redis connection lost");
    },
    set: async () => {
      throw new Error("Redis connection lost");
    },
    del: async () => {
      throw new Error("Redis connection lost");
    },
    smembers: async () => {
      throw new Error("Redis connection lost");
    }
  });

  let calls = 0;
  const first = await cacheService.wrap(
    "feed:test",
    async () => {
      calls += 1;
      return [{ newsId: "N1" }];
    },
    { ttlSeconds: 60, tags: ["feeds", "news"] }
  );
  assert.equal(first.hit, false);
  assert.equal(calls, 1);

  const second = await cacheService.wrap(
    "feed:test",
    async () => {
      calls += 1;
      return [{ newsId: "N2" }];
    },
    { ttlSeconds: 60, tags: ["feeds", "news"] }
  );
  assert.equal(second.hit, true);
  assert.equal(calls, 1);

  await cacheService.invalidateTag("feeds");
  const third = await cacheService.wrap(
    "feed:test",
    async () => {
      calls += 1;
      return [{ newsId: "N3" }];
    },
    { ttlSeconds: 60, tags: ["feeds"] }
  );
  assert.equal(third.hit, false);
  assert.equal(calls, 2);
  resetCacheService();
});

test("LocalJobQueue retries transient failures with backoff and routes exhausted jobs to Dead-Letter Queue", async () => {
  const q = new LocalJobQueue("test-queue", { defaultMaxAttempts: 3, defaultBackoffMs: 10 });
  const attemptLog = [];

  q.setProcessor(async job => {
    attemptLog.push(`${job.data.id}#${job.attemptsMade}`);
    if (job.data.mode === "flaky" && job.attemptsMade < 2) {
      throw new Error("Transient upstream timeout");
    }
    if (job.data.mode === "always_fail") {
      throw new Error("Permanent validation error");
    }
  });

  q.enqueue({ id: "A", mode: "flaky" }, { attempts: 3, backoffMs: 5 });
  q.enqueue({ id: "B", mode: "always_fail" }, { attempts: 2, backoffMs: 5 });
  await q.waitForIdle(2000);

  const st = q.getStatus();
  assert.equal(st.completed, 1, "Flaky job should succeed on retry #2");
  assert.equal(st.deadLetterCount, 1, "Permanent failure should land in Dead-Letter Queue");
  assert.equal(st.recentDeadLetters[0].data.id, "B");
  assert.ok(attemptLog.includes("A#1") && attemptLog.includes("A#2"));
  assert.ok(attemptLog.includes("B#1") && attemptLog.includes("B#2"));

  // Fix processor and replay dead-letter queue
  q.setProcessor(async () => {});
  const replayed = q.retryDeadLetters();
  assert.equal(replayed, 1);
  await q.waitForIdle(2000);
  assert.equal(q.getStatus().deadLetterCount, 0);
  assert.equal(q.getStatus().completed, 2);
});

test("cursor pagination handles encoding, malformed cursors, duplicate timestamps, and end-of-list", () => {
  assert.equal(decodeCursor(""), null);
  assert.equal(decodeCursor("!!!not-valid-base64!!!"), null);
  assert.equal(decodeCursor(Buffer.from("not-json").toString("base64url")), null);

  const cursor = encodeCursor({ v: "2026-06-01T12:00:00.000Z", id: "507f1f77bcf86cd799439011", t: "date" });
  const decoded = decodeCursor(cursor);
  assert.ok(decoded.v instanceof Date);
  assert.equal(decoded.id, "507f1f77bcf86cd799439011");

  const pred = buildKeysetFilter({ sortField: "publishedAt", direction: -1, cursorToken: cursor, idField: "_id" });
  assert.ok(Array.isArray(pred.$or) && pred.$or.length === 2);

  // Page slicing: limit=2 with 3 docs -> hasMore=true and non-null nextCursor; 2 docs -> hasMore=false
  const docs = [
    { _id: "id3", publishedAt: new Date("2026-06-01T12:00:00Z") },
    { _id: "id2", publishedAt: new Date("2026-06-01T12:00:00Z") },
    { _id: "id1", publishedAt: new Date("2026-06-01T12:00:00Z") }
  ];
  const p1 = finalizeCursorPage(docs, { limit: 2, sortField: "publishedAt", idField: "_id" });
  assert.equal(p1.hasMore, true);
  assert.equal(p1.items.length, 2);
  assert.ok(p1.nextCursor);

  const p2 = finalizeCursorPage(docs.slice(2), { limit: 2, sortField: "publishedAt", idField: "_id" });
  assert.equal(p2.hasMore, false);
  assert.equal(p2.nextCursor, null);
});

test("SSE EventBus pub/sub adapter publishes cross-instance events and deduplicates self-echo", () => {
  const published = [];
  setEventBusPubSubAdapter({
    mode: "mock-redis-pubsub",
    publish: (ch, msg) => published.push({ ch, msg }),
    close: async () => {}
  });

  broadcastEvent("breaking_news", { newsId: "N999", title: "Multi-replica alert" });
  assert.equal(published.length, 1);
  assert.equal(getEventBusStatus().mode, "mock-redis-pubsub");

  // Self-echo from same instanceId is ignored
  assert.equal(handlePubSubEnvelope(published[0].msg), false);

  // Inbound message from a different replica instanceId is accepted & fanned out locally
  const remoteMsg = JSON.stringify({
    sourceInstanceId: "inst_remote_99999",
    eventName: "takedown",
    payload: { newsId: "N888", action: "unpublished" }
  });
  assert.equal(handlePubSubEnvelope(remoteMsg), true);

  setEventBusPubSubAdapter(null);
});

test("HTTP optimization helpers negotiate compression, ETag, and immutable hashed asset Cache-Control", () => {
  assert.equal(negotiateEncoding("gzip, deflate, br"), "br");
  assert.equal(negotiateEncoding("gzip, deflate"), "gzip");
  assert.equal(negotiateEncoding("identity"), "identity");

  const etag1 = computeWeakEtag(Buffer.from('{"ok":true}'));
  const etag2 = computeWeakEtag(Buffer.from('{"ok":true}'));
  const etag3 = computeWeakEtag(Buffer.from('{"ok":false}'));
  assert.equal(etag1, etag2);
  assert.notEqual(etag1, etag3);

  const headers = {};
  const mockRes = { setHeader: (k, v) => { headers[k] = v; } };
  setStaticCacheHeaders(mockRes, "/dist-assets/components.a1b2c3d4.css");
  assert.equal(headers["Cache-Control"], "public, max-age=31536000, immutable");
  setStaticCacheHeaders(mockRes, "/index.html");
  assert.equal(headers["Cache-Control"], "no-cache, must-revalidate");
});

// ============================================================================
// HTTP + MongoDB Integration Tests
// ============================================================================

test("Scaling integration: keyset cursor pagination on duplicate timestamps, ETag 304, gzip compression & /admin/queues", async t => {
  process.env.NODE_ENV = "test";
  resetCacheService();
  resetQueueService();
  await connectDB(testMongoUri);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    resetCacheService();
    resetQueueService();
    await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  // 1. Cursor pagination edge case: 5 articles with the EXACT same publishedAt timestamp
  const sharedTime = new Date("2026-12-01T10:00:00.000Z");
  await News.deleteMany({});
  for (let i = 1; i <= 5; i++) {
    await News.create({
      newsId: `NCUR_${i}`,
      title: `Identical Timestamp Article ${i}`,
      description: `Description for cursor keyset tie-breaker test ${i} `.repeat(12),
      source: "Cursor Press",
      category: "Technology",
      language: "en",
      publishedAt: sharedTime
    });
  }

  // Invalid cursor rejected with 400
  const badCurRes = await fetch(`${baseUrl}/api/v1/news?cursor=bad***cursor`);
  assert.equal(badCurRes.status, 400);

  // Walk all 5 identical-timestamp items in pages of 2 -> must visit all 5 with zero duplicates or skips!
  const seenIds = [];
  let cursor = "";
  let pages = 0;
  while (pages < 5) {
    const url = cursor
      ? `${baseUrl}/api/v1/news?cursor=${encodeURIComponent(cursor)}&limit=2`
      : `${baseUrl}/api/v1/news?paginated=true&limit=2`;
    const res = await fetch(url);
    assert.equal(res.status, 200);
    const body = await res.json();
    for (const item of body.items) seenIds.push(item.newsId);
    pages += 1;
    if (!body.hasMore) {
      assert.equal(body.nextCursor, null);
      break;
    }
    cursor = body.nextCursor;
  }
  assert.equal(seenIds.length, 5);
  assert.equal(new Set(seenIds).size, 5, "Cursor pagination must return zero duplicates on identical timestamps");
  assert.equal(pages, 3);

  // 2. Cursor pagination on comments with duplicate timestamps
  await Comment.deleteMany({});
  for (let i = 1; i <= 4; i++) {
    await Comment.create({
      commentId: `CMTCUR_${i}`,
      newsId: "NCUR_1",
      userId: "U101",
      userName: "Venkatesh",
      body: `Cursor comment #${i}`,
      status: "visible",
      createdAt: sharedTime
    });
  }
  const cPage1 = await (await fetch(`${baseUrl}/api/v1/social/comments/NCUR_1?paginated=true&limit=2`)).json();
  assert.equal(cPage1.items.length, 2);
  assert.equal(cPage1.hasMore, true);
  const cPage2 = await (
    await fetch(`${baseUrl}/api/v1/social/comments/NCUR_1?cursor=${encodeURIComponent(cPage1.nextCursor)}&limit=2`)
  ).json();
  assert.equal(cPage2.items.length, 2);
  assert.equal(cPage2.hasMore, false);
  const allCommentIds = [...cPage1.items, ...cPage2.items].map(c => c.commentId);
  assert.equal(new Set(allCommentIds).size, 4);

  // 3. ETag + 304 Not Modified & gzip HTTP compression
  const firstGet = await fetch(`${baseUrl}/api/v1/news?limit=5`, {
    headers: { "Accept-Encoding": "gzip" }
  });
  assert.equal(firstGet.status, 200);
  const etag = firstGet.headers.get("etag");
  assert.ok(etag, "GET /api/v1/news should include ETag header");

  const secondGet = await fetch(`${baseUrl}/api/v1/news?limit=5`, {
    headers: { "If-None-Match": etag }
  });
  assert.equal(secondGet.status, 304);

  // Verify raw gzip encoding over raw HTTP socket/fetch (Node fetch auto-decompresses, so inspect header)
  assert.ok(
    firstGet.headers.get("content-encoding") === "gzip" ||
      (await firstGet.text()).length < 1024
  );

  // 4. /api/v1/admin/queues status & DLQ retry endpoint
  await registerQueueProcessor("digest-generation", async () => {
    throw new Error("Simulated digest worker error");
  });
  await enqueueJob("digest-generation", { userId: "U101" }, { attempts: 1, backoffMs: 5 });
  await new Promise(r => setTimeout(r, 40));

  const qRes = await fetch(`${baseUrl}/api/v1/admin/queues?actorUserId=U101`);
  assert.equal(qRes.status, 200);
  const qBody = await qRes.json();
  assert.equal(qBody.driver, "local-fallback");
  assert.equal(qBody.queues["digest-generation"].deadLetterCount, 1);
  assert.ok(qBody.cache.driver === "memory-lru");

  await registerQueueProcessor("digest-generation", async () => ({ ok: true }));
  const retryRes = await fetch(`${baseUrl}/api/v1/admin/queues/digest-generation/retry-dlq?actorUserId=U101`, {
    method: "POST"
  });
  assert.equal(retryRes.status, 200);
  const retryBody = await retryRes.json();
  assert.equal(retryBody.retried, 1);
});
