import crypto from "crypto";
import mongoose from "mongoose";
import LlmCache, { DEFAULT_CACHE_TTL_DAYS } from "../../models/LlmCache.js";
import { logger } from "../../utils/logger.js";
import { metrics } from "../../utils/metrics.js";
import { noneProvider } from "./providers/noneProvider.js";
import { ollamaProvider } from "./providers/ollamaProvider.js";
import { openaiProvider } from "./providers/openaiProvider.js";
import { anthropicProvider } from "./providers/anthropicProvider.js";
import { sanitizeLlmOutput } from "./promptGuard.js";
import {
  checkAndConsumeQuota,
  getConfiguredDailyQuota,
  getQuotaStatus,
  QuotaExceededError,
  resetInMemoryQuota
} from "./quotaService.js";

export { QuotaExceededError, getQuotaStatus, getConfiguredDailyQuota };

const BUILTIN_PROVIDERS = {
  none: noneProvider,
  ollama: ollamaProvider,
  openai: openaiProvider,
  "openai-compatible": openaiProvider,
  anthropic: anthropicProvider
};

const customProviders = new Map();
const memoryCacheStore = new Map();
let customFetchImpl = null;

export function setLlmFetchImpl(fetchFn) {
  customFetchImpl = typeof fetchFn === "function" ? fetchFn : null;
}

export function registerCustomProvider(name, providerObj) {
  if (!name || !providerObj) return;
  customProviders.set(String(name).toLowerCase(), providerObj);
}

export function clearInMemoryLlmCache() {
  memoryCacheStore.clear();
}

export function resetLlmClient() {
  customFetchImpl = null;
  customProviders.clear();
  memoryCacheStore.clear();
  resetInMemoryQuota();
}

function isDbConnected() {
  return mongoose.connection && mongoose.connection.readyState === 1;
}

/**
 * Resolve active LLM configuration from environment variables with optional overrides.
 */
export function getLlmConfig(overrides = {}) {
  const rawProvider = String(
    overrides.provider ?? process.env.LLM_PROVIDER ?? "none"
  )
    .trim()
    .toLowerCase();

  const normalizedProvider = rawProvider === "openai-compatible" ? "openai" : (rawProvider || "none");
  const impl =
    customProviders.get(normalizedProvider) ||
    BUILTIN_PROVIDERS[normalizedProvider] ||
    noneProvider;

  const model =
    String(overrides.model ?? process.env.LLM_MODEL ?? "").trim() ||
    impl.defaultModel ||
    "extractive-local";
  const baseUrl =
    String(overrides.baseUrl ?? process.env.LLM_BASE_URL ?? "").trim() ||
    impl.defaultBaseUrl ||
    "";
  const apiKey = String(overrides.apiKey ?? process.env.LLM_API_KEY ?? "").trim();

  const parsedTimeout = Number.parseInt(
    String(overrides.timeoutMs ?? process.env.LLM_TIMEOUT_MS ?? 20000),
    10
  );
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 100
      ? Math.min(parsedTimeout, 120000)
      : 20000;

  const parsedTtlDays = Number.parseInt(
    String(overrides.cacheTtlDays ?? process.env.LLM_CACHE_TTL_DAYS ?? DEFAULT_CACHE_TTL_DAYS),
    10
  );
  const cacheTtlDays =
    Number.isFinite(parsedTtlDays) && parsedTtlDays >= 1 ? parsedTtlDays : DEFAULT_CACHE_TTL_DAYS;

  return {
    provider: impl.name,
    providerImpl: impl,
    model,
    baseUrl,
    apiKey,
    timeoutMs,
    cacheTtlDays,
    dailyQuota: getConfiguredDailyQuota(overrides.dailyQuota)
  };
}

/**
 * Compute deterministic SHA-256 cache key from provider, model, taskType, and prompt contents.
 */
export function buildCacheKey({ provider, model, taskType = "general", systemPrompt = "", userPrompt = "" }) {
  const payload = JSON.stringify([provider, model, taskType, systemPrompt, userPrompt]);
  return crypto.createHash("sha256").update(payload).digest("hex");
}

async function readCache(cacheKey) {
  const now = new Date();
  if (isDbConnected()) {
    const entry = await LlmCache.findOneAndUpdate(
      { cacheKey, expiresAt: { $gt: now } },
      { $inc: { hitCount: 1 } },
      { new: true }
    ).lean();
    return entry ? entry.responseText : null;
  }

  const mem = memoryCacheStore.get(cacheKey);
  if (!mem) return null;
  if (mem.expiresAt <= Date.now()) {
    memoryCacheStore.delete(cacheKey);
    return null;
  }
  mem.hitCount++;
  return mem.responseText;
}

async function writeCache({ cacheKey, provider, model, taskType, responseText, cacheTtlDays }) {
  const ttlMs = cacheTtlDays * 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs);

  if (isDbConnected()) {
    await LlmCache.findOneAndUpdate(
      { cacheKey },
      {
        $set: {
          provider,
          model,
          taskType,
          responseText,
          expiresAt
        },
        $setOnInsert: { hitCount: 0 }
      },
      { upsert: true }
    );
    return;
  }

  memoryCacheStore.set(cacheKey, {
    provider,
    model,
    taskType,
    responseText,
    hitCount: 0,
    expiresAt: expiresAt.getTime()
  });
}

/**
 * Generate a non-streaming completion through the configured LLM provider with:
 * - 7-day response cache (LlmCache)
 * - Per-user daily quota enforcement
 * - Metrics recording
 * - Graceful fallback metadata on error/timeout or 'none' provider
 */
export async function generateLlmCompletion({
  systemPrompt = "",
  userPrompt = "",
  taskType = "general",
  userId = "anonymous",
  temperature = 0.2,
  maxTokens = 600,
  skipCache = false,
  ...overrides
} = {}) {
  const started = Date.now();
  const cfg = getLlmConfig(overrides);

  if (cfg.provider === "none") {
    metrics.recordLlmCall({
      provider: "none",
      taskType,
      cached: false,
      fallback: true,
      durationMs: Date.now() - started
    });
    return {
      text: "",
      provider: "none",
      model: cfg.model,
      cached: false,
      fallback: true,
      fallbackReason: "LLM_PROVIDER is set to 'none'"
    };
  }

  const cacheKey = buildCacheKey({
    provider: cfg.provider,
    model: cfg.model,
    taskType,
    systemPrompt,
    userPrompt
  });

  if (!skipCache) {
    try {
      const cachedText = await readCache(cacheKey);
      if (cachedText) {
        const quota = await getQuotaStatus(userId, { limit: cfg.dailyQuota }).catch(() => null);
        metrics.recordLlmCall({
          provider: cfg.provider,
          taskType,
          cached: true,
          fallback: false,
          durationMs: Date.now() - started
        });
        return {
          text: sanitizeLlmOutput(cachedText),
          provider: cfg.provider,
          model: cfg.model,
          cached: true,
          fallback: false,
          quota
        };
      }
    } catch (cacheErr) {
      logger.warn("llm_cache_read_failed", { error: cacheErr.message });
    }
  }

  // Enforce per-user daily quota before invoking an external/local LLM provider
  const quota = await checkAndConsumeQuota(userId, { limit: cfg.dailyQuota });

  try {
    const result = await cfg.providerImpl.generate({
      systemPrompt,
      userPrompt,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      timeoutMs: cfg.timeoutMs,
      temperature,
      maxTokens,
      fetchImpl: customFetchImpl || globalThis.fetch
    });

    const cleanText = sanitizeLlmOutput(result.text);

    if (!skipCache && cleanText) {
      await writeCache({
        cacheKey,
        provider: cfg.provider,
        model: cfg.model,
        taskType,
        responseText: cleanText,
        cacheTtlDays: cfg.cacheTtlDays
      }).catch(err => logger.warn("llm_cache_write_failed", { error: err.message }));
    }

    metrics.recordLlmCall({
      provider: cfg.provider,
      taskType,
      cached: false,
      fallback: false,
      durationMs: Date.now() - started
    });

    return {
      text: cleanText,
      provider: cfg.provider,
      model: cfg.model,
      cached: false,
      fallback: false,
      quota
    };
  } catch (err) {
    logger.warn("llm_provider_fallback", {
      provider: cfg.provider,
      model: cfg.model,
      taskType,
      reason: err.message
    });

    metrics.recordLlmCall({
      provider: cfg.provider,
      taskType,
      cached: false,
      fallback: true,
      durationMs: Date.now() - started
    });

    return {
      text: "",
      provider: cfg.provider,
      model: cfg.model,
      cached: false,
      fallback: true,
      fallbackReason: err.message,
      quota
    };
  }
}

/**
 * Stream a completion token-by-token through the configured LLM provider.
 * Uses cached responses immediately if available, enforces daily quota,
 * and signals graceful fallback on error/timeout or 'none' provider.
 */
export async function streamLlmCompletion(
  {
    systemPrompt = "",
    userPrompt = "",
    taskType = "chat",
    userId = "anonymous",
    temperature = 0.2,
    maxTokens = 700,
    skipCache = false,
    ...overrides
  } = {},
  onChunk
) {
  const started = Date.now();
  const cfg = getLlmConfig(overrides);

  if (cfg.provider === "none") {
    metrics.recordLlmCall({
      provider: "none",
      taskType,
      cached: false,
      fallback: true,
      durationMs: Date.now() - started
    });
    return {
      text: "",
      provider: "none",
      model: cfg.model,
      cached: false,
      fallback: true,
      fallbackReason: "LLM_PROVIDER is set to 'none'"
    };
  }

  const cacheKey = buildCacheKey({
    provider: cfg.provider,
    model: cfg.model,
    taskType,
    systemPrompt,
    userPrompt
  });

  if (!skipCache) {
    try {
      const cachedText = await readCache(cacheKey);
      if (cachedText) {
        const cleanCached = sanitizeLlmOutput(cachedText);
        if (onChunk) {
          const words = cleanCached.split(/(\s+)/);
          for (let i = 0; i < words.length; i += 6) {
            await onChunk(words.slice(i, i + 6).join(""));
          }
        }
        const quota = await getQuotaStatus(userId, { limit: cfg.dailyQuota }).catch(() => null);
        metrics.recordLlmCall({
          provider: cfg.provider,
          taskType,
          cached: true,
          fallback: false,
          durationMs: Date.now() - started
        });
        return {
          text: cleanCached,
          provider: cfg.provider,
          model: cfg.model,
          cached: true,
          fallback: false,
          quota
        };
      }
    } catch (cacheErr) {
      logger.warn("llm_cache_read_failed", { error: cacheErr.message });
    }
  }

  const quota = await checkAndConsumeQuota(userId, { limit: cfg.dailyQuota });

  try {
    let streamedAny = false;
    const result = await cfg.providerImpl.stream(
      {
        systemPrompt,
        userPrompt,
        model: cfg.model,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        timeoutMs: cfg.timeoutMs,
        temperature,
        maxTokens,
        fetchImpl: customFetchImpl || globalThis.fetch
      },
      async delta => {
        streamedAny = true;
        if (onChunk) await onChunk(delta);
      }
    );

    const cleanText = sanitizeLlmOutput(result.text);

    if (!skipCache && cleanText) {
      await writeCache({
        cacheKey,
        provider: cfg.provider,
        model: cfg.model,
        taskType,
        responseText: cleanText,
        cacheTtlDays: cfg.cacheTtlDays
      }).catch(err => logger.warn("llm_cache_write_failed", { error: err.message }));
    }

    metrics.recordLlmCall({
      provider: cfg.provider,
      taskType,
      cached: false,
      fallback: false,
      durationMs: Date.now() - started
    });

    return {
      text: cleanText,
      provider: cfg.provider,
      model: cfg.model,
      cached: false,
      fallback: false,
      streamedAny,
      quota
    };
  } catch (err) {
    logger.warn("llm_stream_fallback", {
      provider: cfg.provider,
      model: cfg.model,
      taskType,
      reason: err.message
    });

    metrics.recordLlmCall({
      provider: cfg.provider,
      taskType,
      cached: false,
      fallback: true,
      durationMs: Date.now() - started
    });

    return {
      text: "",
      provider: cfg.provider,
      model: cfg.model,
      cached: false,
      fallback: true,
      fallbackReason: err.message,
      quota
    };
  }
}

export const llmClient = {
  getConfig: getLlmConfig,
  generate: generateLlmCompletion,
  stream: streamLlmCompletion,
  getQuotaStatus
};
