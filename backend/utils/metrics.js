const startedAt = Date.now();

const state = {
  totalRequests: 0,
  status2xx: 0,
  status4xx: 0,
  status5xx: 0,
  totalLatencyMs: 0,
  rssSyncRuns: 0,
  lastRssSyncAt: null,
  lastRssInserted: 0,
  abMetrics: {
    A: { impressions: 0, engagements: 0 },
    B: { impressions: 0, engagements: 0 }
  },
  llm: {
    totalCalls: 0,
    providerCalls: 0,
    cacheHits: 0,
    cacheMisses: 0,
    fallbacks: 0,
    quotaRejected: 0,
    injectionsBlocked: 0,
    totalLatencyMs: 0,
    byProvider: { none: 0, ollama: 0, openai: 0, anthropic: 0, custom: 0 },
    byTask: {}
  }
};

export const metrics = {
  recordRequest(statusCode, durationMs) {
    state.totalRequests++;
    state.totalLatencyMs += durationMs;
    if (statusCode >= 500) state.status5xx++;
    else if (statusCode >= 400) state.status4xx++;
    else state.status2xx++;
  },

  recordRssSync(inserted) {
    state.rssSyncRuns++;
    state.lastRssSyncAt = new Date().toISOString();
    state.lastRssInserted = inserted;
  },

  recordExperimentImpression(group) {
    const g = group === "A" ? "A" : "B";
    state.abMetrics[g].impressions++;
  },

  recordExperimentEngagement(group) {
    const g = group === "A" ? "A" : "B";
    state.abMetrics[g].engagements++;
  },

  recordLlmCall({
    provider = "none",
    taskType = "general",
    cached = false,
    fallback = false,
    durationMs = 0
  } = {}) {
    state.llm.totalCalls++;
    state.llm.totalLatencyMs += Number(durationMs) || 0;
    if (cached) {
      state.llm.cacheHits++;
    } else {
      state.llm.cacheMisses++;
      if (!fallback && provider !== "none") {
        state.llm.providerCalls++;
      }
    }
    if (fallback) {
      state.llm.fallbacks++;
    }

    const pKey = Object.prototype.hasOwnProperty.call(state.llm.byProvider, provider)
      ? provider
      : "custom";
    state.llm.byProvider[pKey] = (state.llm.byProvider[pKey] || 0) + 1;

    const tKey = String(taskType || "general").slice(0, 40);
    state.llm.byTask[tKey] = (state.llm.byTask[tKey] || 0) + 1;
  },

  recordLlmQuotaRejected() {
    state.llm.quotaRejected++;
  },

  recordPromptInjectionBlocked(count = 1) {
    state.llm.injectionsBlocked += Math.max(1, Number(count) || 1);
  },

  snapshot() {
    const avgLatencyMs = state.totalRequests
      ? Number((state.totalLatencyMs / state.totalRequests).toFixed(2))
      : 0;
    const ctrA = state.abMetrics.A.impressions
      ? Number(((state.abMetrics.A.engagements / state.abMetrics.A.impressions) * 100).toFixed(1))
      : 0;
    const ctrB = state.abMetrics.B.impressions
      ? Number(((state.abMetrics.B.engagements / state.abMetrics.B.impressions) * 100).toFixed(1))
      : 0;
    const llmAvgLatencyMs = state.llm.totalCalls
      ? Number((state.llm.totalLatencyMs / state.llm.totalCalls).toFixed(2))
      : 0;

    return {
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      memoryMB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      totalRequests: state.totalRequests,
      avgLatencyMs,
      responses: {
        ok: state.status2xx,
        clientError: state.status4xx,
        serverError: state.status5xx
      },
      rssScheduler: {
        runs: state.rssSyncRuns,
        lastRunAt: state.lastRssSyncAt,
        lastInserted: state.lastRssInserted
      },
      abTesting: {
        A_contentBased: { ...state.abMetrics.A, ctrPercent: ctrA },
        B_hybrid: { ...state.abMetrics.B, ctrPercent: ctrB }
      },
      llm: {
        totalCalls: state.llm.totalCalls,
        providerCalls: state.llm.providerCalls,
        cacheHits: state.llm.cacheHits,
        cacheMisses: state.llm.cacheMisses,
        fallbacks: state.llm.fallbacks,
        quotaRejected: state.llm.quotaRejected,
        injectionsBlocked: state.llm.injectionsBlocked,
        avgLatencyMs: llmAvgLatencyMs,
        byProvider: { ...state.llm.byProvider },
        byTask: { ...state.llm.byTask }
      }
    };
  }
};
