import test, { after, before, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connectDB, disconnectDB } from "../config/db.js";
import { resetAndSeed } from "../scripts/seed.js";
import { reindexEmbeddings } from "../scripts/reindex-embeddings.js";
import { createApp } from "../app.js";
import News from "../models/News.js";
import {
  computeFallbackEmbedding,
  cosineSimilarity,
  DEFAULT_EMBEDDING_DIMENSION,
  generateEmbedding,
  normalizeVector,
  resetEmbeddingProvider,
  setEmbeddingFetchImpl,
  setLocalPipelineLoader
} from "../services/embeddingService.js";
import {
  computeHybridScore,
  computeKeywordScore,
  rankArticlesBySemanticSimilarity,
  rankArticlesHybrid
} from "../services/searchService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const TEST_DB_URI =
  process.env.TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/news_recommendation_test_semantic";

// ---------------------------------------------------------------------------
// Pure Unit Tests (no MongoDB required)
// ---------------------------------------------------------------------------

test("Embedding determinism and unit L2 normalization", async () => {
  const vec1 = computeFallbackEmbedding("rising fuel costs");
  const vec2 = computeFallbackEmbedding("rising fuel costs");

  assert.equal(vec1.length, DEFAULT_EMBEDDING_DIMENSION);
  assert.deepEqual(vec1, vec2);

  const norm = Math.sqrt(vec1.reduce((acc, v) => acc + v * v, 0));
  assert.ok(Math.abs(norm - 1) < 1e-3, `Expected unit norm ~1, got ${norm}`);

  const genA = await generateEmbedding("Petrol price hike hits commuters", {
    provider: "fallback"
  });
  const genB = await generateEmbedding("Petrol price hike hits commuters", {
    provider: "fallback"
  });
  assert.deepEqual(genA.vector, genB.vector);
  assert.equal(genA.fallback, true);
});

test("Cosine similarity math handles identical, orthogonal, opposite, and invalid vectors", () => {
  assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
  assert.equal(cosineSimilarity([1, 2, 3], [-1, -2, -3]), -1);
  assert.equal(cosineSimilarity([3, 4], [6, 8]), 1);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);
  assert.deepEqual(normalizeVector([3, 4]), [0.6, 0.8]);
});

test("Hybrid score blends 0.6 semantic + 0.4 keyword with clamping", () => {
  assert.equal(computeHybridScore(0.8, 0.5), 0.68);
  assert.equal(computeHybridScore(1.0, 0.0), 0.6);
  assert.equal(computeHybridScore(0.0, 1.0), 0.4);
  assert.equal(computeHybridScore(1.5, -0.5), 0.6);

  const kwHit = computeKeywordScore(
    { title: "Cloud Native Vector Databases", description: "MongoDB pipelines", keywords: ["Cloud"] },
    "vector databases"
  );
  const kwMiss = computeKeywordScore(
    { title: "Petrol price hike hits commuters", description: "Daily motorists face steeper pump tariffs", keywords: ["Transport"] },
    "rising fuel costs"
  );
  assert.ok(kwHit > 0.5);
  assert.equal(kwMiss, 0);
});

test("Fallback triggers gracefully when local transformer model or remote provider is unavailable", async () => {
  try {
    // 1. Local @xenova/transformers unavailable
    setLocalPipelineLoader(async () => {
      throw new Error("Simulated offline model failure");
    });
    const localFallback = await generateEmbedding("rising fuel costs", {
      provider: "local",
      model: "all-MiniLM-L6-v2"
    });
    assert.equal(localFallback.fallback, true);
    assert.equal(localFallback.provider, "fallback");
    assert.equal(localFallback.vector.length, DEFAULT_EMBEDDING_DIMENSION);
    assert.ok(localFallback.fallbackReason.includes("Simulated offline model failure"));

    // 2. OpenAI-compatible remote provider unavailable
    setEmbeddingFetchImpl(async () => {
      throw new Error("ECONNREFUSED");
    });
    const remoteFallback = await generateEmbedding("rising fuel costs", {
      provider: "openai",
      url: "http://127.0.0.1:9999/v1/embeddings",
      model: "text-embedding-3-small"
    });
    assert.equal(remoteFallback.fallback, true);
    assert.equal(remoteFallback.provider, "fallback");
    assert.equal(remoteFallback.vector.length, DEFAULT_EMBEDDING_DIMENSION);

    // 3. OpenAI-compatible happy path
    setEmbeddingFetchImpl(async () => ({
      ok: true,
      json: async () => ({
        data: [{ index: 0, embedding: [3, 4] }]
      })
    }));
    const openaiOk = await generateEmbedding("test", {
      provider: "openai",
      url: "http://mock-openai.local/v1/embeddings",
      model: "text-embedding-3-small"
    });
    assert.equal(openaiOk.fallback, false);
    assert.equal(openaiOk.provider, "openai");
    assert.deepEqual(openaiOk.vector, [0.6, 0.8]);

    // 4. Ollama happy path
    setEmbeddingFetchImpl(async () => ({
      ok: true,
      json: async () => ({
        embeddings: [[0, 5]]
      })
    }));
    const ollamaOk = await generateEmbedding("test", {
      provider: "ollama",
      url: "http://127.0.0.1:11434/api/embed",
      model: "nomic-embed-text"
    });
    assert.equal(ollamaOk.fallback, false);
    assert.equal(ollamaOk.provider, "ollama");
    assert.deepEqual(ollamaOk.vector, [0, 1]);
  } finally {
    resetEmbeddingProvider();
  }
});

test("Acceptance (unit): searching 'rising fuel costs' ranks 'Petrol price hike hits commuters' #1 without shared keywords", () => {
  const articles = [
    {
      newsId: "A1",
      title: "India Secures Thrilling Last-Over Victory in International Cricket Series",
      description: "Pace bowling sealed a decisive cricket win at a packed stadium.",
      publishedAt: new Date("2026-12-10T10:00:00Z")
    },
    {
      newsId: "A2",
      title: "Petrol price hike hits commuters",
      description: "Daily motorists and public transit riders face steeper pump tariffs this week.",
      publishedAt: new Date("2026-12-09T10:00:00Z")
    },
    {
      newsId: "A3",
      title: "Deep-Space Observatory Captures High-Resolution Exoplanet Atmosphere Data",
      description: "Astronomers announced new spectroscopy findings on a distant rocky planet.",
      publishedAt: new Date("2026-12-11T10:00:00Z")
    }
  ].map(art => ({
    ...art,
    embedding: computeFallbackEmbedding(`${art.title}. ${art.description}`)
  }));

  const queryVec = computeFallbackEmbedding("rising fuel costs");
  const ranked = rankArticlesBySemanticSimilarity(queryVec, articles, { limit: 3 });

  assert.ok(ranked.length >= 1);
  assert.equal(ranked[0].newsId, "A2");
  assert.equal(ranked[0].title, "Petrol price hike hits commuters");
  assert.ok(ranked[0].semanticScore > 0.35, `Expected strong semantic match, got ${ranked[0].semanticScore}`);
  assert.equal(ranked[0].embedding, undefined);

  const hybridRanked = rankArticlesHybrid("rising fuel costs", queryVec, articles, { limit: 3 });
  assert.equal(hybridRanked[0].newsId, "A2");
  assert.equal(hybridRanked[0].keywordScore, 0);
  assert.equal(
    hybridRanked[0].hybridScore,
    computeHybridScore(hybridRanked[0].semanticScore, hybridRanked[0].keywordScore)
  );
});

// ---------------------------------------------------------------------------
// Integration Tests (Express API + MongoDB)
// ---------------------------------------------------------------------------

describe("Semantic Search, Hybrid Sort, Related Articles & Reindex API Integration", () => {
  let server;
  let baseUrl;
  let originalProvider;
  let originalAtlasIndex;

  before(async () => {
    originalProvider = process.env.EMBEDDING_PROVIDER;
    originalAtlasIndex = process.env.ATLAS_VECTOR_INDEX;
    process.env.EMBEDDING_PROVIDER = "fallback";
    delete process.env.ATLAS_VECTOR_INDEX;
    resetEmbeddingProvider();

    await connectDB(TEST_DB_URI);
    await resetAndSeed();

    const app = createApp({ frontendDir, enableRateLimit: false });
    server = app.listen(0);
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (originalProvider === undefined) delete process.env.EMBEDDING_PROVIDER;
    else process.env.EMBEDDING_PROVIDER = originalProvider;

    if (originalAtlasIndex === undefined) delete process.env.ATLAS_VECTOR_INDEX;
    else process.env.ATLAS_VECTOR_INDEX = originalAtlasIndex;

    resetEmbeddingProvider();

    if (server) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDB();
  });

  test("Seeded articles have persisted embeddings and POST /api/v1/news auto-embeds new articles", async () => {
    const seeded = await News.findOne({ newsId: "N101" }).lean();
    assert.ok(Array.isArray(seeded.embedding) && seeded.embedding.length > 0);
    assert.ok(seeded.embeddingModel.length > 0);

    const createRes = await fetch(`${baseUrl}/api/v1/news`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Petrol price hike hits commuters",
        description: "Motorists and bus riders adjust budgets after overnight pump tariff revisions.",
        source: "Business Today",
        url: "https://example.com/petrol-commuters"
      })
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.embedding, undefined);
    assert.ok(created.embeddingModel.length > 0);

    const stored = await News.findOne({ newsId: created.newsId }).lean();
    assert.ok(Array.isArray(stored.embedding));
    assert.equal(stored.embedding.length, DEFAULT_EMBEDDING_DIMENSION);
  });

  test("Acceptance (API): GET /api/v1/news/semantic-search and Hybrid sort find 'Petrol price hike hits commuters' for 'rising fuel costs'", async () => {
    const badRes = await fetch(`${baseUrl}/api/v1/news/semantic-search?q=a`);
    assert.equal(badRes.status, 400);

    const semRes = await fetch(
      `${baseUrl}/api/v1/news/semantic-search?q=${encodeURIComponent("rising fuel costs")}&limit=5`
    );
    assert.equal(semRes.status, 200);
    const semData = await semRes.json();
    assert.equal(semData.mode, "semantic");
    assert.equal(semData.engine, "in-memory");
    assert.ok(semData.results.length > 0);
    assert.equal(semData.results[0].title, "Petrol price hike hits commuters");
    assert.ok(semData.results[0].semanticScore > 0);
    assert.equal(semData.results[0].embedding, undefined);

    const hybridRes = await fetch(
      `${baseUrl}/api/v1/news?keyword=${encodeURIComponent("rising fuel costs")}&sort=hybrid&limit=5`
    );
    assert.equal(hybridRes.status, 200);
    const hybridList = await hybridRes.json();
    assert.ok(Array.isArray(hybridList) && hybridList.length > 0);
    assert.equal(hybridList[0].title, "Petrol price hike hits commuters");
    assert.equal(typeof hybridList[0].hybridScore, "number");
    assert.equal(typeof hybridList[0].semanticScore, "number");
    assert.equal(typeof hybridList[0].keywordScore, "number");
  });

  test("GET /api/v1/news/:newsId/related returns semantically related articles excluding self", async () => {
    const badId = await fetch(`${baseUrl}/api/v1/news/bad$id/related`);
    assert.equal(badId.status, 400);

    const missing = await fetch(`${baseUrl}/api/v1/news/N999999/related`);
    assert.equal(missing.status, 404);

    const res = await fetch(`${baseUrl}/api/v1/news/N101/related?limit=4`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.newsId, "N101");
    assert.equal(body.method, "embedding");
    assert.ok(body.related.length > 0 && body.related.length <= 4);
    assert.equal(body.related.some(item => item.newsId === "N101"), false);
    assert.equal(typeof body.related[0].similarityScore, "number");
    // N113 is in the same AI enterprise domain and should rank among the top related stories
    assert.ok(body.related.some(item => item.newsId === "N113"));
  });

  test("reindexEmbeddings back-fills articles with missing embeddings in batches", async () => {
    await News.updateMany(
      { newsId: { $in: ["N102", "N103", "N104"] } },
      { $set: { embedding: [], embeddingModel: "" } }
    );

    const summary = await reindexEmbeddings({ batchSize: 2, force: false, silent: true });
    assert.equal(summary.total, 3);
    assert.equal(summary.updated, 3);
    assert.equal(summary.batches, 2);

    const refreshed = await News.find({ newsId: { $in: ["N102", "N103", "N104"] } }).lean();
    for (const doc of refreshed) {
      assert.equal(doc.embedding.length, DEFAULT_EMBEDDING_DIMENSION);
      assert.ok(doc.embeddingModel.length > 0);
    }
  });

  test("Atlas $vectorSearch path gracefully falls back to in-memory cosine search on local MongoDB", async () => {
    process.env.ATLAS_VECTOR_INDEX = "news_embedding_idx";
    try {
      const res = await fetch(
        `${baseUrl}/api/v1/news/semantic-search?q=${encodeURIComponent("rising fuel costs")}&limit=3`
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.engine, "in-memory");
      assert.ok(data.results.length > 0);
      assert.equal(data.results[0].title, "Petrol price hike hits commuters");
    } finally {
      delete process.env.ATLAS_VECTOR_INDEX;
    }
  });
});
