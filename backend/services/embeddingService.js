import { logger } from "../utils/logger.js";
import { normalizeIndicToLatin } from "./languageService.js";

export const DEFAULT_LOCAL_MODEL = "Xenova/all-MiniLM-L6-v2";
export const DEFAULT_OPENAI_MODEL = "text-embedding-3-small";
export const DEFAULT_OLLAMA_MODEL = "nomic-embed-text";
export const DEFAULT_OPENAI_URL = "https://api.openai.com/v1/embeddings";
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434/api/embed";
export const DEFAULT_EMBEDDING_DIMENSION = 384;

const FALLBACK_MODEL_NAME = "local-semantic-fallback-v1";
const LOCAL_RETRY_COOLDOWN_MS = 60_000;

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "for", "with", "that", "this", "from",
  "into", "over", "under", "after", "before", "about", "above", "below", "to",
  "of", "in", "on", "at", "by", "as", "is", "are", "was", "were", "be", "been",
  "being", "have", "has", "had", "do", "does", "did", "will", "would", "shall",
  "should", "can", "could", "may", "might", "must", "it", "its", "their", "they",
  "them", "we", "our", "you", "your", "he", "she", "his", "her", "not", "no",
  "so", "if", "then", "than", "when", "where", "which", "who", "what", "why", "how"
]);

/**
 * Lightweight domain concept clusters used ONLY by the deterministic offline fallback
 * when neither @xenova/transformers nor an external embedding endpoint is available.
 */
const SEMANTIC_CONCEPTS = {
  energy_fuel: [
    "fuel", "fuels", "petrol", "gasoline", "diesel", "crude", "oil", "gas",
    "pump", "refinery", "kerosene", "lpg", "barrel", "opec", "octane", "bunker"
  ],
  price_increase: [
    "rising", "rise", "rises", "rose", "hike", "hikes", "hiked", "surge", "surges",
    "surging", "soar", "soars", "soaring", "jump", "jumps", "spike", "spikes",
    "climb", "climbs", "increase", "increases", "increasing", "inflation",
    "skyrocket", "expensive", "higher", "upward", "record"
  ],
  cost_pricing: [
    "cost", "costs", "costly", "price", "prices", "pricing", "fare", "fares",
    "tariff", "tariffs", "bill", "bills", "expense", "expenses", "affordability",
    "budget", "rate", "rates", "fee", "fees", "spend", "spending", "charge"
  ],
  commute_transit: [
    "commuter", "commuters", "commute", "commuting", "driver", "drivers",
    "motorist", "motorists", "traffic", "transport", "transportation", "transit",
    "highway", "road", "roads", "vehicle", "vehicles", "car", "cars", "bus",
    "train", "rail", "metro", "flight", "aviation", "logistics", "shipping", "port"
  ],
  ai_ml: [
    "ai", "artificial", "intelligence", "ml", "machine", "learning", "llm",
    "llms", "model", "models", "neural", "automation", "reasoning", "inference",
    "quantized", "chatbot", "agent", "generative", "transformer", "nlp", "copilot"
  ],
  chips_hardware: [
    "chip", "chips", "semiconductor", "semiconductors", "silicon", "gpu", "gpus",
    "cpu", "processor", "processors", "hardware", "edge", "datacenter", "server",
    "compute", "quantum", "accelerator"
  ],
  cloud_data: [
    "cloud", "database", "databases", "mongodb", "vector", "semantic", "analytics",
    "pipeline", "pipelines", "scalable", "dashboard", "dashboards", "intelligence",
    "data", "warehouse", "warehouses", "query", "search", "index", "software"
  ],
  cyber_security: [
    "cybersecurity", "security", "breach", "hack", "hacker", "malware", "ransomware",
    "phishing", "passkey", "passkeys", "encryption", "fintech", "vulnerability",
    "firewall", "privacy", "audit", "compliance", "regulator", "regulators", "sandbox"
  ],
  business_finance: [
    "business", "market", "markets", "stock", "stocks", "finance", "financial",
    "economy", "economic", "startup", "startups", "venture", "capital", "funding",
    "investment", "investor", "investors", "revenue", "profit", "ipo", "bank",
    "banking", "enterprise", "trade", "supply", "governance", "analyst", "analysts"
  ],
  sports_competition: [
    "sport", "sports", "cricket", "football", "soccer", "tennis", "match", "game",
    "tournament", "league", "championship", "stadium", "victory", "win", "trophy",
    "goal", "goals", "bowling", "batting", "over", "quarterfinal", "quarterfinals",
    "knockout", "coach", "coaches", "athlete", "athletes", "player", "players",
    "squad", "squads", "team", "fans", "midfield", "possession"
  ],
  science_space: [
    "science", "scientific", "space", "astronomy", "astronomer", "astronomers",
    "nasa", "isro", "exoplanet", "planet", "telescope", "observatory", "orbit",
    "satellite", "rocket", "spectroscopy", "atmosphere", "cosmos", "research",
    "researcher", "researchers", "scientist", "scientists", "laboratory", "discovery"
  ],
  climate_renewables: [
    "climate", "renewable", "renewables", "solar", "wind", "battery", "batteries",
    "sodium", "lithium", "grid", "storage", "clean", "green", "carbon", "emissions",
    "microgrid", "microgrids", "sustainability", "power", "energy", "utility"
  ],
  health_medicine: [
    "health", "healthcare", "medical", "medicine", "clinical", "trial", "trials",
    "hospital", "doctor", "doctors", "patient", "patients", "vaccine", "immune",
    "cardiac", "cardiovascular", "heart", "biomarker", "biomarkers", "disease",
    "treatment", "therapy", "preventive", "sleep", "recovery", "fitness", "wellness",
    "blood", "injury", "injuries", "wearable", "sensors"
  ],
  education_learning: [
    "education", "university", "college", "school", "student", "students",
    "curriculum", "curricula", "course", "courses", "coding", "programming",
    "algorithm", "algorithms", "mentoring", "edtech", "learning", "teacher",
    "professor", "degree", "exam", "campus", "labs"
  ]
};

const WORD_TO_CONCEPTS = (() => {
  const map = new Map();
  for (const [concept, words] of Object.entries(SEMANTIC_CONCEPTS)) {
    for (const word of words) {
      const existing = map.get(word) || [];
      existing.push(concept);
      map.set(word, existing);
    }
  }
  return map;
})();

let cachedLocalPipeline = null;
let cachedLocalModel = "";
let localPipelineFailedAt = 0;

let customLocalPipelineLoader = null;
let customFetchImpl = null;

/**
 * Configure a custom loader for @xenova/transformers (primarily for unit tests).
 */
export function setLocalPipelineLoader(loaderFn) {
  customLocalPipelineLoader = typeof loaderFn === "function" ? loaderFn : null;
  cachedLocalPipeline = null;
  cachedLocalModel = "";
  localPipelineFailedAt = 0;
}

/**
 * Configure a custom fetch implementation for remote embedding providers (primarily for unit tests).
 */
export function setEmbeddingFetchImpl(fetchFn) {
  customFetchImpl = typeof fetchFn === "function" ? fetchFn : null;
}

/**
 * Reset cached provider state between tests or configuration changes.
 */
export function resetEmbeddingProvider() {
  cachedLocalPipeline = null;
  cachedLocalModel = "";
  localPipelineFailedAt = 0;
  customLocalPipelineLoader = null;
  customFetchImpl = null;
}

/**
 * Resolve the active embedding provider settings from environment variables.
 */
export function getEmbeddingConfig(overrides = {}) {
  const provider = String(
    overrides.provider ?? process.env.EMBEDDING_PROVIDER ?? "local"
  )
    .trim()
    .toLowerCase();

  let defaultModel = DEFAULT_LOCAL_MODEL;
  let defaultUrl = "";

  if (provider === "openai" || provider === "openai-compatible") {
    defaultModel = DEFAULT_OPENAI_MODEL;
    defaultUrl = DEFAULT_OPENAI_URL;
  } else if (provider === "ollama") {
    defaultModel = DEFAULT_OLLAMA_MODEL;
    defaultUrl = DEFAULT_OLLAMA_URL;
  } else if (provider === "fallback") {
    defaultModel = FALLBACK_MODEL_NAME;
  }

  let model = String(overrides.model ?? process.env.EMBEDDING_MODEL ?? defaultModel).trim() || defaultModel;
  if (provider === "local" && !model.includes("/")) {
    model = `Xenova/${model}`;
  }

  const url = String(overrides.url ?? process.env.EMBEDDING_URL ?? defaultUrl).trim() || defaultUrl;
  const apiKey = String(overrides.apiKey ?? process.env.EMBEDDING_API_KEY ?? "").trim();

  const parsedDim = Number.parseInt(
    String(overrides.dimension ?? process.env.EMBEDDING_DIMENSION ?? DEFAULT_EMBEDDING_DIMENSION),
    10
  );
  const dimension = Number.isFinite(parsedDim) && parsedDim >= 32 && parsedDim <= 4096
    ? parsedDim
    : DEFAULT_EMBEDDING_DIMENSION;

  return {
    provider: provider === "openai-compatible" ? "openai" : provider,
    model,
    url,
    apiKey,
    dimension
  };
}

/**
 * Normalize a numeric vector to unit L2 length.
 */
export function normalizeVector(vec) {
  if (!Array.isArray(vec) || vec.length === 0) return [];
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const val = Number(vec[i]) || 0;
    sumSq += val * val;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm === 0) {
    return vec.map(() => 0);
  }
  return vec.map(v => Number(((Number(v) || 0) / norm).toFixed(6)));
}

/**
 * Compute cosine similarity between two numeric vectors in [-1, 1].
 */
export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB)) return 0;
  if (vecA.length === 0 || vecA.length !== vecB.length) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    const a = Number(vecA[i]) || 0;
    const b = Number(vecB[i]) || 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!Number.isFinite(denom) || denom === 0) return 0;

  const raw = dot / denom;
  return Math.max(-1, Math.min(1, Number(raw.toFixed(6))));
}

function fnv1aHash(str, seed = 2166136261) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function simpleStem(word) {
  if (word.length <= 4) return word;
  if (word.endsWith("ies") && word.length > 5) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 4) return word.slice(0, -1);
  return word;
}

function projectFeature(vec, key, weight, projections = 2) {
  const dim = vec.length;
  for (let p = 0; p < projections; p++) {
    const h = fnv1aHash(`${key}#${p}`, 2166136261 + p * 97);
    const idx = h % dim;
    const sign = (fnv1aHash(`${key}@${p}`, 374761393 + p * 131) & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  }
}

/**
 * Deterministic, zero-dependency semantic fallback embedder.
 * Produces an L2-normalized vector of `dimensions` floats using signed feature hashing
 * over words, stems, character trigrams, and lightweight semantic concept clusters.
 */
export function computeFallbackEmbedding(text = "", dimensions = DEFAULT_EMBEDDING_DIMENSION) {
  const dim = Number.isFinite(dimensions) && dimensions >= 32 ? dimensions : DEFAULT_EMBEDDING_DIMENSION;
  const vec = new Array(dim).fill(0);
  const rawStr = String(text || "");
  const bridgedLatin = normalizeIndicToLatin(rawStr);
  const combinedSource = bridgedLatin ? `${rawStr} ${bridgedLatin}` : rawStr;
  const cleaned = combinedSource
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return vec;

  const rawTokens = cleaned.split(" ").filter(Boolean);
  const contentTokens = rawTokens.filter(t => t.length >= 2 && !STOP_WORDS.has(t));
  const tokens = contentTokens.length > 0 ? contentTokens : rawTokens;

  const conceptHits = new Map();

  for (const token of tokens) {
    const stem = simpleStem(token);

    // Direct word + stem features
    projectFeature(vec, `w:${token}`, 1.0, 2);
    if (stem !== token) {
      projectFeature(vec, `s:${stem}`, 0.85, 2);
    }

    // Character 3-grams for morphological resilience
    if (token.length >= 4) {
      const padded = `^${token}$`;
      for (let i = 0; i <= padded.length - 3; i++) {
        projectFeature(vec, `g:${padded.slice(i, i + 3)}`, 0.2, 1);
      }
    }

    // Semantic concept projection for synonyms and related vocabulary
    const matchedConcepts = new Set([
      ...(WORD_TO_CONCEPTS.get(token) || []),
      ...(WORD_TO_CONCEPTS.get(stem) || [])
    ]);
    for (const concept of matchedConcepts) {
      conceptHits.set(concept, (conceptHits.get(concept) || 0) + 1);
    }
  }

  // Emphasize shared semantic concepts across multiple orthogonal-like hashed coordinates
  for (const [concept, count] of conceptHits.entries()) {
    const scaledWeight = 2.6 * (1 + Math.min(count - 1, 3) * 0.35);
    projectFeature(vec, `concept:${concept}`, scaledWeight, 6);
  }

  return normalizeVector(vec);
}

/**
 * Compose canonical text for embedding an article document.
 */
export function buildArticleEmbeddingText(article = {}) {
  const parts = [
    article.title || "",
    article.description || "",
    Array.isArray(article.keywords) && article.keywords.length
      ? `Topics: ${article.keywords.join(", ")}`
      : "",
    article.category && article.category !== "General" ? `Category: ${article.category}` : "",
    article.content ? String(article.content).slice(0, 1500) : ""
  ].filter(Boolean);

  return parts.join(". ").trim();
}

async function loadLocalPipeline(modelName) {
  if (cachedLocalPipeline && cachedLocalModel === modelName) {
    return cachedLocalPipeline;
  }

  if (localPipelineFailedAt && Date.now() - localPipelineFailedAt < LOCAL_RETRY_COOLDOWN_MS) {
    throw new Error("Local embedding model temporarily unavailable (cooldown active)");
  }

  const loadPromise = (async () => {
    if (customLocalPipelineLoader) {
      return await customLocalPipelineLoader(modelName);
    }
    // Indirection prevents bundlers like esbuild from failing when optional dependency is absent
    const pkgName = "@xenova/transformers";
    const transformers = await import(pkgName);
    const pipelineFn = transformers.pipeline || transformers.default?.pipeline;
    if (typeof pipelineFn !== "function") {
      throw new Error("@xenova/transformers does not export pipeline()");
    }
    return await pipelineFn("feature-extraction", modelName);
  })();

  cachedLocalModel = modelName;
  cachedLocalPipeline = loadPromise;

  try {
    return await loadPromise;
  } catch (err) {
    cachedLocalPipeline = null;
    cachedLocalModel = "";
    localPipelineFailedAt = Date.now();
    throw err;
  }
}

async function embedWithLocalTransformers(texts, modelName) {
  const extractor = await loadLocalPipeline(modelName);
  const vectors = [];

  for (const text of texts) {
    const output = await extractor(text, { pooling: "mean", normalize: true });
    let raw;
    if (output && typeof output.tolist === "function") {
      const list = output.tolist();
      raw = Array.isArray(list[0]) ? list[0] : list;
    } else if (output && output.data) {
      raw = Array.from(output.data);
    } else if (Array.isArray(output)) {
      raw = Array.isArray(output[0]) ? output[0] : output;
    } else {
      throw new Error("Unexpected embedding tensor format from local transformer pipeline");
    }
    vectors.push(normalizeVector(raw));
  }

  return vectors;
}

async function embedWithOpenAI(texts, { url, model, apiKey }) {
  const fetchFn = customFetchImpl || globalThis.fetch;
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json"
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetchFn(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      input: texts.length === 1 ? texts[0] : texts
    }),
    signal: AbortSignal.timeout(15000)
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error?.message || `OpenAI-compatible embedding HTTP ${response.status}`);
  }

  const rows = Array.isArray(payload.data) ? [...payload.data] : [];
  if (rows.length !== texts.length) {
    throw new Error("Embedding response length mismatch from OpenAI-compatible provider");
  }

  rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  return rows.map(row => {
    if (!Array.isArray(row?.embedding) || row.embedding.length === 0) {
      throw new Error("Invalid embedding vector in OpenAI-compatible response");
    }
    return normalizeVector(row.embedding);
  });
}

async function embedWithOllama(texts, { url, model }) {
  const fetchFn = customFetchImpl || globalThis.fetch;
  const isLegacyEndpoint = /\/api\/embeddings\/?$/i.test(url);

  if (isLegacyEndpoint) {
    const vectors = [];
    for (const text of texts) {
      const response = await fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ model, prompt: text }),
        signal: AbortSignal.timeout(15000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(payload.embedding)) {
        throw new Error(payload?.error || `Ollama embedding HTTP ${response.status}`);
      }
      vectors.push(normalizeVector(payload.embedding));
    }
    return vectors;
  }

  const response = await fetchFn(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      model,
      input: texts.length === 1 ? texts[0] : texts
    }),
    signal: AbortSignal.timeout(15000)
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || `Ollama embedding HTTP ${response.status}`);
  }

  if (Array.isArray(payload.embeddings) && payload.embeddings.length === texts.length) {
    return payload.embeddings.map(vec => normalizeVector(vec));
  }
  if (Array.isArray(payload.embedding) && texts.length === 1) {
    return [normalizeVector(payload.embedding)];
  }
  throw new Error("Invalid embedding response format from Ollama provider");
}

/**
 * Generate embeddings for a batch of texts using the configured provider,
 * falling back gracefully to the deterministic local semantic embedder if unavailable.
 */
export async function generateEmbeddingsBatch(texts = [], options = {}) {
  const cleanTexts = texts.map(t => String(t || "").trim());
  if (cleanTexts.length === 0) {
    const cfg = getEmbeddingConfig(options);
    return {
      vectors: [],
      model: cfg.model,
      provider: cfg.provider,
      fallback: false
    };
  }

  const cfg = getEmbeddingConfig(options);

  if (cfg.provider === "fallback") {
    return {
      vectors: cleanTexts.map(t => computeFallbackEmbedding(t, cfg.dimension)),
      model: FALLBACK_MODEL_NAME,
      provider: "fallback",
      fallback: true
    };
  }

  try {
    let vectors;
    if (cfg.provider === "openai") {
      vectors = await embedWithOpenAI(cleanTexts, cfg);
    } else if (cfg.provider === "ollama") {
      vectors = await embedWithOllama(cleanTexts, cfg);
    } else {
      vectors = await embedWithLocalTransformers(cleanTexts, cfg.model);
    }

    return {
      vectors,
      model: cfg.model,
      provider: cfg.provider,
      fallback: false
    };
  } catch (err) {
    logger.warn("embedding_provider_fallback", {
      provider: cfg.provider,
      model: cfg.model,
      reason: err.message
    });

    return {
      vectors: cleanTexts.map(t => computeFallbackEmbedding(t, cfg.dimension)),
      model: FALLBACK_MODEL_NAME,
      provider: "fallback",
      fallback: true,
      fallbackReason: err.message
    };
  }
}

/**
 * Generate a single normalized embedding vector for arbitrary text.
 */
export async function generateEmbedding(text, options = {}) {
  const result = await generateEmbeddingsBatch([text], options);
  return {
    vector: result.vectors[0] || [],
    model: result.model,
    provider: result.provider,
    fallback: result.fallback,
    ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {})
  };
}

/**
 * Generate an embedding vector for a news article object.
 */
export async function generateArticleEmbedding(article, options = {}) {
  const text = buildArticleEmbeddingText(article);
  return generateEmbedding(text, options);
}
