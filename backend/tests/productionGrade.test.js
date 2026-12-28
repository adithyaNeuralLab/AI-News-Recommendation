import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";

import { createApp } from "../app.js";
import { connectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { exportBackupSnapshot, pruneOldBackups } from "../scripts/backup.js";
import { restoreBackupSnapshot, verifyBackupFile } from "../scripts/restore.js";
import { renderPrometheusMetrics } from "../services/observabilityService.js";
import { cacheService, resetCacheService, setRedisCacheClient } from "../services/cacheService.js";
import { llmClient, resetLlmClient, setLlmFetchImpl } from "../services/llm/llmClient.js";
import { summarizeArticle } from "../services/summarizationService.js";
import {
  buildNewsFixture,
  buildUserFixture,
  mutateFixture
} from "./helpers/factory.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const testMongoUri =
  process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/news_recommendation_test_prod";

// ============================================================================
// Pure Unit Tests (Factory Mutations, Prometheus Format & Graceful Degradation)
// ============================================================================

test("test factory produces isolated fixtures and applies dot-path mutations cleanly", () => {
  const userA = buildUserFixture();
  const userB = mutateFixture(userA, {
    role: "admin",
    "preferences.location.city": "Mysuru"
  });

  assert.equal(userA.role, "reader");
  assert.equal(userA.preferences.location.city, "Bengaluru");
  assert.equal(userB.role, "admin");
  assert.equal(userB.preferences.location.city, "Mysuru");

  const art = buildNewsFixture({ isBreaking: true });
  assert.equal(art.isBreaking, true);
  assert.ok(art.newsId.startsWith("NF"));
});

test("Prometheus /metrics exposition includes HTTP histogram, SSE, queue depth, LLM calls & cache hit ratio", async () => {
  const prom = await renderPrometheusMetrics();
  for (const metricName of [
    "ainewshub_http_request_duration_seconds_bucket",
    'le="+Inf"',
    "ainewshub_http_request_duration_seconds_sum",
    "ainewshub_http_request_duration_seconds_count",
    "ainewshub_http_requests_total",
    "ainewshub_sse_active_connections",
    "ainewshub_queue_depth",
    "ainewshub_llm_calls_total",
    "ainewshub_cache_hit_ratio"
  ]) {
    assert.ok(prom.includes(metricName), `Prometheus output missing '${metricName}'`);
  }
});

test("CHAOS graceful degradation: LLM provider outage falls back cleanly to extractive summary", async () => {
  resetLlmClient();
  const prevProvider = process.env.LLM_PROVIDER;
  const prevUrl = process.env.LLM_BASE_URL;
  process.env.LLM_PROVIDER = "ollama";
  process.env.LLM_BASE_URL = "http://127.0.0.1:11434";

  setLlmFetchImpl(async () => {
    throw new Error("ECONNREFUSED: LLM provider down");
  });

  try {
    const article = buildNewsFixture();
    const res = await summarizeArticle(article, {
      mode: "short",
      userId: "U101"
    });
    assert.ok(res.summary && res.summary.length > 10, "Extractive fallback summary must still be returned");
    assert.equal(res.fallback, true);
  } finally {
    resetLlmClient();
    if (prevProvider === undefined) delete process.env.LLM_PROVIDER;
    else process.env.LLM_PROVIDER = prevProvider;
    if (prevUrl === undefined) delete process.env.LLM_BASE_URL;
    else process.env.LLM_BASE_URL = prevUrl;
  }
});

test("CHAOS graceful degradation: Redis outage falls back to in-memory LRU without throwing", async () => {
  resetCacheService();
  setRedisCacheClient({
    get: async () => { throw new Error("Redis ECONNREFUSED"); },
    set: async () => { throw new Error("Redis ECONNREFUSED"); },
    del: async () => { throw new Error("Redis ECONNREFUSED"); },
    smembers: async () => { throw new Error("Redis ECONNREFUSED"); }
  });

  await cacheService.set("chaos:key", { ok: true }, { ttlSeconds: 30, tags: ["chaos"] });
  const hit = await cacheService.get("chaos:key");
  assert.deepEqual(hit, { ok: true });
  resetCacheService();
});

// ============================================================================
// HTTP + MongoDB Production-Grade Tests (/healthz, /readyz, /metrics, Backup/Restore)
// ============================================================================

test("Health endpoints (/healthz, /readyz), /metrics, X-Request-Id, Mongo outage degradation & verified backup/restore", async t => {
  process.env.NODE_ENV = "test";
  await connectDB(testMongoUri);
  await resetAndSeed();

  const app = createApp({ frontendDir, enableRateLimit: false });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "ainewshub-backup-test-"));

  t.after(async () => {
    fs.rmSync(tmpBackupDir, { recursive: true, force: true });
    await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  // 1. /healthz returns 200 + echoes X-Request-Id
  const customReqId = "req-prod-check-999";
  const healthz = await fetch(`${baseUrl}/healthz`, {
    headers: { "X-Request-Id": customReqId }
  });
  assert.equal(healthz.status, 200);
  assert.equal(healthz.headers.get("x-request-id"), customReqId);
  assert.ok(healthz.headers.get("x-trace-id"));
  assert.equal((await healthz.json()).status, "alive");

  // 2. /readyz returns 200 when MongoDB is connected
  const readyzUp = await fetch(`${baseUrl}/readyz`);
  assert.equal(readyzUp.status, 200);
  const readyUpBody = await readyzUp.json();
  assert.equal(readyUpBody.ready, true);
  assert.equal(readyUpBody.checks.mongodb, "up");

  // 3. /metrics returns Prometheus 0.0.4 text format
  const metricsRes = await fetch(`${baseUrl}/metrics`);
  assert.equal(metricsRes.status, 200);
  assert.ok((metricsRes.headers.get("content-type") || "").includes("text/plain"));
  const metricsText = await metricsRes.text();
  assert.ok(metricsText.includes("# TYPE ainewshub_http_request_duration_seconds histogram"));

  // 4. Backup with SHA-256 checksum + retention pruning + verified restore --dry-run
  const backup = await exportBackupSnapshot(tmpBackupDir, { retentionDays: 14 });
  assert.ok(fs.existsSync(backup.filePath));
  assert.match(backup.checksum, /^[a-f0-9]{64}$/);
  assert.ok(backup.counts.news > 0);

  const verified = verifyBackupFile(backup.filePath);
  assert.equal(verified.checksumVerified, true);

  const dryRunReport = await restoreBackupSnapshot(backup.filePath, { dryRun: true });
  assert.equal(dryRunReport.dryRun, true);
  assert.equal(dryRunReport.checksumVerified, true);
  assert.equal(dryRunReport.collections.news.applied, 0);
  assert.equal(dryRunReport.collections.news.plannedUpserts, backup.counts.news);

  // Tampering with backup file fails SHA-256 verification
  const tamperedPath = path.join(tmpBackupDir, "tampered.json");
  const raw = JSON.parse(fs.readFileSync(backup.filePath, "utf8"));
  raw.collections.news = [];
  fs.writeFileSync(tamperedPath, JSON.stringify(raw), "utf8");
  assert.throws(() => verifyBackupFile(tamperedPath), /checksum mismatch/i);

  // Retention pruning deletes old backups
  const stalePath = path.join(tmpBackupDir, "ainewshub-backup-2020-01-01T00-00-00-000Z.json");
  fs.writeFileSync(stalePath, "{}", "utf8");
  const oldDate = new Date("2020-01-01T00:00:00Z");
  fs.utimesSync(stalePath, oldDate, oldDate);
  const pruneRes = pruneOldBackups(tmpBackupDir, 14);
  assert.ok(pruneRes.removed.includes(path.basename(stalePath)));

  // 5. CHAOS: When MongoDB disconnects, /healthz stays 200 (alive) while /readyz returns 503 (not_ready)
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();

  const healthzWhileDbDown = await fetch(`${baseUrl}/healthz`);
  assert.equal(healthzWhileDbDown.status, 200, "Liveness probe /healthz must stay 200 during DB outage");

  const readyzWhileDbDown = await fetch(`${baseUrl}/readyz`);
  assert.equal(readyzWhileDbDown.status, 503, "Readiness probe /readyz must return 503 when MongoDB is down");
  const readyDownBody = await readyzWhileDbDown.json();
  assert.equal(readyDownBody.ready, false);
  assert.equal(readyDownBody.checks.mongodb, "down");
});
