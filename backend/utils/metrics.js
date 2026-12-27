const startedAt = Date.now();

export const LATENCY_BUCKETS_SEC = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

const state = {
  totalRequests: 0,
  status2xx: 0,
  status4xx: 0,
  status5xx: 0,
  totalLatencyMs: 0,
  latencyBucketCounts: LATENCY_BUCKETS_SEC.map(() => 0),
  latencyInfCount: 0,
  latencySumSec: 0,
  rssSyncRuns: 0,
  lastRssSyncAt: null,
  lastRssInserted: 0,
  abMetrics: {
    A: { impressions: 0, engagements: 0, totalDwellSeconds: 0, dwellEvents: 0 },
    B: { impressions: 0, engagements: 0, totalDwellSeconds: 0, dwellEvents: 0 },
    C: { impressions: 0, engagements: 0, totalDwellSeconds: 0, dwellEvents: 0 }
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

function normalizeArm(group) {
  if (group === "A" || group === "B" || group === "C") return group;
  return "B";
}

function summarizeArm(arm) {
  const ctrPercent = arm.impressions
    ? Number(((arm.engagements / arm.impressions) * 100).toFixed(1))
    : 0;
  const avgDwellSeconds = arm.dwellEvents
    ? Number((arm.totalDwellSeconds / arm.dwellEvents).toFixed(1))
    : (arm.engagements ? Number((arm.totalDwellSeconds / arm.engagements).toFixed(1)) : 0);
  return {
    impressions: arm.impressions,
    engagements: arm.engagements,
    totalDwellSeconds: Number(arm.totalDwellSeconds.toFixed(1)),
    dwellEvents: arm.dwellEvents,
    ctrPercent,
    avgDwellSeconds
  };
}

function computeLiftPct(candidate, baseline) {
  if (!baseline || baseline <= 0) {
    return candidate > 0 ? 100 : 0;
  }
  return Number((((candidate - baseline) / baseline) * 100).toFixed(1));
}

export const metrics = {
  recordRequest(statusCode, durationMs) {
    const safeMs = Math.max(0, Number(durationMs) || 0);
    const sec = safeMs / 1000;
    state.totalRequests++;
    state.totalLatencyMs += safeMs;
    state.latencySumSec += sec;
    state.latencyInfCount++;
    for (let i = 0; i < LATENCY_BUCKETS_SEC.length; i++) {
      if (sec <= LATENCY_BUCKETS_SEC[i]) {
        state.latencyBucketCounts[i]++;
      }
    }
    if (statusCode >= 500) state.status5xx++;
    else if (statusCode >= 400) state.status4xx++;
    else state.status2xx++;
  },

  getLatencyHistogram() {
    return {
      buckets: LATENCY_BUCKETS_SEC.map((le, i) => ({
        le,
        count: state.latencyBucketCounts[i]
      })),
      count: state.latencyInfCount,
      sumSeconds: Number(state.latencySumSec.toFixed(6))
    };
  },

  recordRssSync(inserted) {
    state.rssSyncRuns++;
    state.lastRssSyncAt = new Date().toISOString();
    state.lastRssInserted = inserted;
  },

  recordExperimentImpression(group) {
    const g = normalizeArm(group);
    state.abMetrics[g].impressions++;
  },

  recordExperimentEngagement(group, dwellSeconds = 0) {
    const g = normalizeArm(group);
    state.abMetrics[g].engagements++;
    const dwell = Number(dwellSeconds) || 0;
    if (dwell > 0) {
      state.abMetrics[g].totalDwellSeconds += dwell;
      state.abMetrics[g].dwellEvents++;
    }
  },

  recordExperimentDwell(group, dwellSeconds = 0) {
    const g = normalizeArm(group);
    const dwell = Number(dwellSeconds) || 0;
    if (dwell > 0) {
      state.abMetrics[g].totalDwellSeconds += dwell;
      state.abMetrics[g].dwellEvents++;
    }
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
    const armA = summarizeArm(state.abMetrics.A);
    const armB = summarizeArm(state.abMetrics.B);
    const armC = summarizeArm(state.abMetrics.C);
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
        A_contentBased: armA,
        B_hybrid: armB,
        C_embeddingMmr: armC,
        lift: {
          B_vs_A_ctrLiftPct: computeLiftPct(armB.ctrPercent, armA.ctrPercent),
          C_vs_A_ctrLiftPct: computeLiftPct(armC.ctrPercent, armA.ctrPercent),
          B_vs_A_dwellLiftPct: computeLiftPct(armB.avgDwellSeconds, armA.avgDwellSeconds),
          C_vs_A_dwellLiftPct: computeLiftPct(armC.avgDwellSeconds, armA.avgDwellSeconds)
        }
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
