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
      }
    };
  }
};
