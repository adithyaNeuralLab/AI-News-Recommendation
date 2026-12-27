import mongoose from "mongoose";
import { metrics } from "../utils/metrics.js";
import { cacheService } from "./cacheService.js";
import { getEventBusStatus } from "./eventBus.js";
import { getQueuesStatus } from "./queueService.js";
import { logger } from "../utils/logger.js";

let otelSdk = null;
let sentryClient = null;
let observabilityState = {
  otelEnabled: false,
  otelEndpoint: "",
  sentryEnabled: false
};

/**
 * Optional OpenTelemetry OTLP tracing bootstrap (controlled by OTEL_EXPORTER_OTLP_ENDPOINT).
 * Gracefully degrades to W3C Trace Context headers when unset or SDK not installed.
 */
export async function initOpenTelemetry() {
  const endpoint = (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "").trim();
  if (!endpoint) return { enabled: false, mode: "trace-context-only" };

  try {
    const [{ NodeSDK }, { OTLPTraceExporter }] = await Promise.all([
      import("@opentelemetry/sdk-node"),
      import("@opentelemetry/exporter-trace-otlp-http")
    ]);
    const traceExporter = new OTLPTraceExporter({ url: endpoint });
    otelSdk = new NodeSDK({
      serviceName: (process.env.OTEL_SERVICE_NAME || "ai-newshub").trim(),
      traceExporter
    });
    await otelSdk.start();
    observabilityState.otelEnabled = true;
    observabilityState.otelEndpoint = endpoint;
    logger.info("opentelemetry_initialized", { endpoint });
    return { enabled: true, mode: "otlp-http", endpoint };
  } catch (err) {
    logger.warn("opentelemetry_unavailable_using_trace_headers", { error: err.message });
    return { enabled: false, mode: "trace-context-only", error: err.message };
  }
}

export async function shutdownOpenTelemetry() {
  if (otelSdk && typeof otelSdk.shutdown === "function") {
    await otelSdk.shutdown().catch(() => {});
  }
  otelSdk = null;
}

/**
 * Optional Sentry error reporting bootstrap (controlled by SENTRY_DSN).
 */
export async function initSentry() {
  const dsn = (process.env.SENTRY_DSN || "").trim();
  if (!dsn) return { enabled: false };

  try {
    const Sentry = await import("@sentry/node");
    Sentry.init({
      dsn,
      environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || "development",
      tracesSampleRate: 0.1
    });
    sentryClient = Sentry;
    observabilityState.sentryEnabled = true;
    logger.info("sentry_initialized");
    return { enabled: true };
  } catch (err) {
    logger.warn("sentry_unavailable", { error: err.message });
    return { enabled: false, error: err.message };
  }
}

export function captureException(err, context = {}) {
  if (!err) return;
  if (sentryClient && typeof sentryClient.captureException === "function") {
    try {
      sentryClient.captureException(err, { extra: context });
    } catch {
      // Never throw inside error reporting
    }
  }
}

export function getObservabilityStatus() {
  return { ...observabilityState };
}

/**
 * Readiness check for `/readyz` (MongoDB required; Redis & Queues checked with graceful degradation).
 */
export async function getReadinessStatus() {
  const dbConnected = mongoose.connection?.readyState === 1;
  const cacheStats = cacheService.getStats();
  const queues = await getQueuesStatus().catch(() => ({ driver: "local-fallback", queues: {} }));
  const bus = getEventBusStatus();

  const redisCheck = !cacheStats.redisConfigured
    ? "not_configured_using_lru"
    : cacheStats.driver === "redis"
      ? "connected"
      : "degraded_lru_fallback";

  const status = !dbConnected
    ? "not_ready"
    : redisCheck === "degraded_lru_fallback"
      ? "degraded"
      : "ready";

  return {
    ready: dbConnected,
    status,
    timestamp: new Date().toISOString(),
    checks: {
      mongodb: dbConnected ? "up" : "down",
      redis: redisCheck,
      queues: {
        driver: queues.driver,
        registered: Object.keys(queues.queues || {}).length
      },
      eventBus: bus.mode
    }
  };
}

function escapePromLabel(val) {
  return String(val ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", " ");
}

/**
 * Render metrics in Prometheus 0.0.4 text exposition format (`/metrics`).
 */
export async function renderPrometheusMetrics() {
  const snap = metrics.snapshot();
  const hist = metrics.getLatencyHistogram();
  const cacheStats = cacheService.getStats();
  const bus = getEventBusStatus();
  const queues = await getQueuesStatus().catch(() => ({ queues: {} }));

  const cacheHits = (cacheStats.lru?.hits || 0) + (cacheStats.redis?.hits || 0);
  const cacheMisses = (cacheStats.lru?.misses || 0) + (cacheStats.redis?.misses || 0);
  const cacheRatio = cacheHits + cacheMisses > 0
    ? Number((cacheHits / (cacheHits + cacheMisses)).toFixed(4))
    : 0;

  const lines = [
    "# HELP ainewshub_process_uptime_seconds Process uptime in seconds.",
    "# TYPE ainewshub_process_uptime_seconds gauge",
    `ainewshub_process_uptime_seconds ${snap.uptimeSeconds}`,
    "",
    "# HELP ainewshub_process_resident_memory_bytes Resident set size memory in bytes.",
    "# TYPE ainewshub_process_resident_memory_bytes gauge",
    `ainewshub_process_resident_memory_bytes ${process.memoryUsage().rss}`,
    "",
    "# HELP ainewshub_http_requests_total Total HTTP requests handled by status class.",
    "# TYPE ainewshub_http_requests_total counter",
    `ainewshub_http_requests_total{status_class="2xx"} ${snap.responses.ok}`,
    `ainewshub_http_requests_total{status_class="4xx"} ${snap.responses.clientError}`,
    `ainewshub_http_requests_total{status_class="5xx"} ${snap.responses.serverError}`,
    "",
    "# HELP ainewshub_http_request_duration_seconds HTTP request latency histogram in seconds.",
    "# TYPE ainewshub_http_request_duration_seconds histogram",
    ...hist.buckets.map(b => `ainewshub_http_request_duration_seconds_bucket{le="${b.le}"} ${b.count}`),
    `ainewshub_http_request_duration_seconds_bucket{le="+Inf"} ${hist.count}`,
    `ainewshub_http_request_duration_seconds_sum ${hist.sumSeconds}`,
    `ainewshub_http_request_duration_seconds_count ${hist.count}`,
    "",
    "# HELP ainewshub_sse_active_connections Current active Server-Sent Events connections.",
    "# TYPE ainewshub_sse_active_connections gauge",
    `ainewshub_sse_active_connections ${bus.connectedClients || 0}`,
    "",
    "# HELP ainewshub_cache_hit_ratio Combined Redis and LRU cache hit ratio (0 to 1).",
    "# TYPE ainewshub_cache_hit_ratio gauge",
    `ainewshub_cache_hit_ratio ${cacheRatio}`,
    "# HELP ainewshub_cache_hits_total Total cache hits.",
    "# TYPE ainewshub_cache_hits_total counter",
    `ainewshub_cache_hits_total ${cacheHits}`,
    "# HELP ainewshub_cache_misses_total Total cache misses.",
    "# TYPE ainewshub_cache_misses_total counter",
    `ainewshub_cache_misses_total ${cacheMisses}`,
    "",
    "# HELP ainewshub_llm_calls_total Total LLM calls grouped by outcome.",
    "# TYPE ainewshub_llm_calls_total counter",
    `ainewshub_llm_calls_total{outcome="total"} ${snap.llm.totalCalls}`,
    `ainewshub_llm_calls_total{outcome="provider"} ${snap.llm.providerCalls}`,
    `ainewshub_llm_calls_total{outcome="cache_hit"} ${snap.llm.cacheHits}`,
    `ainewshub_llm_calls_total{outcome="fallback"} ${snap.llm.fallbacks}`,
    `ainewshub_llm_calls_total{outcome="quota_rejected"} ${snap.llm.quotaRejected}`,
    "",
    "# HELP ainewshub_queue_depth Current background job queue depth by queue and state.",
    "# TYPE ainewshub_queue_depth gauge"
  ];

  for (const [qName, q] of Object.entries(queues.queues || {})) {
    const lbl = escapePromLabel(qName);
    lines.push(`ainewshub_queue_depth{queue="${lbl}",state="waiting"} ${q.waiting || 0}`);
    lines.push(`ainewshub_queue_depth{queue="${lbl}",state="active"} ${q.active || 0}`);
    lines.push(`ainewshub_queue_depth{queue="${lbl}",state="retrying"} ${q.retrying || 0}`);
    lines.push(`ainewshub_queue_depth{queue="${lbl}",state="dead_letter"} ${q.deadLetterCount || 0}`);
  }

  return `${lines.join("\n")}\n`;
}
