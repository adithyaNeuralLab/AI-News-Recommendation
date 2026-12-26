import { logger } from "../utils/logger.js";

export const QUEUE_NAMES = [
  "rss-fetch",
  "embedding-generation",
  "translation",
  "digest-generation",
  "notification-dispatch"
];

/**
 * In-process async job queue with exponential-backoff retries and Dead-Letter Queue (DLQ).
 * Used automatically whenever REDIS_URL or BullMQ is not configured/installed.
 */
export class LocalJobQueue {
  constructor(name, { defaultMaxAttempts = 3, defaultBackoffMs = 500 } = {}) {
    this.name = name;
    this.defaultMaxAttempts = Math.max(1, Number(defaultMaxAttempts) || 3);
    this.defaultBackoffMs = Math.max(0, Number(defaultBackoffMs) || 0);
    this.processor = null;
    this.pending = [];
    this.activeCount = 0;
    this.completedCount = 0;
    this.failedAttempts = 0;
    this.retryingCount = 0;
    this.deadLetter = [];
    this.idleResolvers = [];
    this.retryTimers = new Set();
  }

  clearTimers() {
    for (const t of this.retryTimers) {
      clearTimeout(t);
    }
    this.retryTimers.clear();
  }

  setProcessor(fn) {
    this.processor = typeof fn === "function" ? fn : null;
    this._drain();
  }

  enqueue(data = {}, { attempts = this.defaultMaxAttempts, backoffMs = this.defaultBackoffMs } = {}) {
    const job = {
      jobId: `JOB_${this.name}_${Date.now()}_${Math.floor(Math.random() * 100000)}`,
      queue: this.name,
      data,
      attemptsMade: 0,
      maxAttempts: Math.max(1, Number(attempts) || this.defaultMaxAttempts),
      backoffMs: Math.max(0, Number(backoffMs) ?? this.defaultBackoffMs),
      createdAt: new Date().toISOString(),
      lastError: ""
    };
    this.pending.push(job);
    this._drain();
    return job;
  }

  _notifyIdleIfDone() {
    if (this.pending.length === 0 && this.activeCount === 0 && this.retryingCount === 0) {
      const resolvers = this.idleResolvers.splice(0);
      for (const resolve of resolvers) resolve();
    }
  }

  waitForIdle(timeoutMs = 5000) {
    if (this.pending.length === 0 && this.activeCount === 0 && this.retryingCount === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Queue '${this.name}' idle timeout`)), timeoutMs);
      this.idleResolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  _drain() {
    if (!this.processor || this.activeCount > 0 || this.pending.length === 0) {
      this._notifyIdleIfDone();
      return;
    }

    const job = this.pending.shift();
    this.activeCount += 1;
    job.attemptsMade += 1;

    Promise.resolve()
      .then(() => this.processor(job))
      .then(() => {
        this.activeCount -= 1;
        this.completedCount += 1;
        this._drain();
      })
      .catch(err => {
        this.activeCount -= 1;
        this.failedAttempts += 1;
        job.lastError = String(err?.message || err || "Job failed").slice(0, 300);

        if (job.attemptsMade < job.maxAttempts) {
          const delay = job.backoffMs * Math.pow(2, job.attemptsMade - 1);
          this.retryingCount += 1;
          const timer = setTimeout(() => {
            this.retryTimers.delete(timer);
            this.retryingCount -= 1;
            this.pending.push(job);
            this._drain();
          }, delay);
          this.retryTimers.add(timer);
        } else {
          this.deadLetter.unshift({
            ...job,
            failedAt: new Date().toISOString()
          });
          if (this.deadLetter.length > 50) {
            this.deadLetter.length = 50;
          }
          logger.warn("queue_job_dead_lettered", {
            queue: this.name,
            jobId: job.jobId,
            attemptsMade: job.attemptsMade,
            error: job.lastError
          });
          this._drain();
        }
      });
  }

  retryDeadLetters() {
    const items = this.deadLetter.splice(0);
    for (const item of items) {
      this.enqueue(item.data, { attempts: item.maxAttempts, backoffMs: item.backoffMs });
    }
    return items.length;
  }

  getStatus() {
    return {
      name: this.name,
      waiting: this.pending.length,
      active: this.activeCount,
      retrying: this.retryingCount,
      completed: this.completedCount,
      failedAttempts: this.failedAttempts,
      deadLetterCount: this.deadLetter.length,
      recentDeadLetters: this.deadLetter.slice(0, 10)
    };
  }
}

const localQueues = new Map();
const bullQueues = new Map();
const bullWorkers = new Map();
const bullDeadLetters = new Map();
let activeDriver = "local-fallback";
let bullInitAttempted = false;

function getOrCreateLocalQueue(name) {
  if (!localQueues.has(name)) {
    const maxAttempts = Number.parseInt(process.env.QUEUE_MAX_ATTEMPTS || "3", 10) || 3;
    const backoffMs = Number.parseInt(process.env.QUEUE_BACKOFF_MS || "1000", 10) || 1000;
    localQueues.set(
      name,
      new LocalJobQueue(name, { defaultMaxAttempts: maxAttempts, defaultBackoffMs: backoffMs })
    );
  }
  return localQueues.get(name);
}

async function tryInitBullMq(name, processorFn) {
  const redisUrl = (process.env.REDIS_URL || "").trim();
  if (!redisUrl) return false;
  if (bullQueues.has(name)) return true;
  if (bullInitAttempted && activeDriver !== "bullmq") return false;

  bullInitAttempted = true;
  try {
    const bullmq = await import("bullmq");
    const parsed = new URL(redisUrl);
    const connection = {
      host: parsed.hostname || "127.0.0.1",
      port: Number(parsed.port || 6379),
      password: parsed.password || undefined
    };
    const queue = new bullmq.Queue(name, { connection });
    bullQueues.set(name, queue);
    bullDeadLetters.set(name, []);

    if (processorFn) {
      const worker = new bullmq.Worker(name, processorFn, { connection, concurrency: 2 });
      worker.on("failed", (job, err) => {
        if (job && job.attemptsMade >= (job.opts?.attempts || 3)) {
          const dlq = bullDeadLetters.get(name) || [];
          dlq.unshift({
            jobId: String(job.id),
            queue: name,
            data: job.data,
            attemptsMade: job.attemptsMade,
            maxAttempts: job.opts?.attempts || 3,
            lastError: String(err?.message || "Failed").slice(0, 300),
            failedAt: new Date().toISOString()
          });
          bullDeadLetters.set(name, dlq.slice(0, 50));
        }
      });
      bullWorkers.set(name, worker);
    }

    activeDriver = "bullmq";
    return true;
  } catch (err) {
    logger.warn("bullmq_unavailable_using_local_queue", { error: err.message });
    activeDriver = "local-fallback";
    return false;
  }
}

export async function registerQueueProcessor(queueName, handler) {
  const local = getOrCreateLocalQueue(queueName);
  local.setProcessor(handler);
  await tryInitBullMq(queueName, handler);
}

export async function enqueueJob(queueName, data = {}, opts = {}) {
  const attempts = Math.max(1, Number(opts.attempts ?? process.env.QUEUE_MAX_ATTEMPTS ?? 3) || 3);
  const backoffMs = Math.max(0, Number(opts.backoffMs ?? process.env.QUEUE_BACKOFF_MS ?? 1000) || 0);

  if (bullQueues.has(queueName)) {
    try {
      const q = bullQueues.get(queueName);
      const bullJob = await q.add(queueName, data, {
        attempts,
        backoff: { type: "exponential", delay: backoffMs },
        removeOnComplete: 100,
        removeOnFail: 100
      });
      return { driver: "bullmq", jobId: String(bullJob.id), queue: queueName };
    } catch (err) {
      logger.warn("bullmq_enqueue_fallback", { queue: queueName, error: err.message });
    }
  }

  const local = getOrCreateLocalQueue(queueName);
  const job = local.enqueue(data, { attempts, backoffMs });
  return { driver: "local-fallback", ...job };
}

export async function getQueuesStatus() {
  const queues = {};

  for (const name of QUEUE_NAMES) {
    if (bullQueues.has(name)) {
      try {
        const counts = await bullQueues.get(name).getJobCounts("waiting", "active", "completed", "failed", "delayed");
        const dlq = bullDeadLetters.get(name) || [];
        queues[name] = {
          name,
          waiting: counts.waiting || 0,
          active: counts.active || 0,
          retrying: counts.delayed || 0,
          completed: counts.completed || 0,
          failedAttempts: counts.failed || 0,
          deadLetterCount: dlq.length,
          recentDeadLetters: dlq.slice(0, 10)
        };
        continue;
      } catch {
        // Fall back to local status
      }
    }
    queues[name] = getOrCreateLocalQueue(name).getStatus();
  }

  return {
    driver: activeDriver,
    redisConfigured: Boolean((process.env.REDIS_URL || "").trim()),
    queues
  };
}

export async function retryDeadLetterQueue(queueName) {
  if (!QUEUE_NAMES.includes(queueName)) {
    const err = new Error(`Unknown queue '${queueName}'`);
    err.status = 400;
    throw err;
  }

  if (bullQueues.has(queueName)) {
    const dlq = bullDeadLetters.get(queueName) || [];
    const count = dlq.length;
    bullDeadLetters.set(queueName, []);
    for (const item of dlq) {
      await enqueueJob(queueName, item.data, { attempts: item.maxAttempts });
    }
    return { queue: queueName, retried: count, driver: "bullmq" };
  }

  const local = getOrCreateLocalQueue(queueName);
  const retried = local.retryDeadLetters();
  return { queue: queueName, retried, driver: "local-fallback" };
}

export async function initDefaultQueueProcessors() {
  await registerQueueProcessor("rss-fetch", async () => {
    const { syncRssFeeds } = await import("./rssService.js");
    return syncRssFeeds();
  });

  await registerQueueProcessor("embedding-generation", async job => {
    const { generateArticleEmbedding } = await import("./embeddingService.js");
    const News = (await import("../models/News.js")).default;
    const { newsId } = job.data || {};
    if (!newsId) return null;
    const art = await News.findOne({ newsId }).lean();
    if (!art) return null;
    const emb = await generateArticleEmbedding(art);
    await News.updateOne({ newsId }, { $set: { embedding: emb.vector, embeddingModel: emb.model } });
    return { newsId, model: emb.model };
  });

  await registerQueueProcessor("translation", async job => {
    const { translateArticleContent } = await import("./translationService.js");
    return translateArticleContent(job.data || {});
  });

  await registerQueueProcessor("digest-generation", async job => {
    const { generateUserDigest } = await import("./digestService.js");
    const { userId, period } = job.data || {};
    if (!userId) return null;
    return generateUserDigest(userId, period || "");
  });

  await registerQueueProcessor("notification-dispatch", async job => {
    const { dispatchNotification } = await import("./notificationDispatcher.js");
    return dispatchNotification(job.data || {});
  });
}

export async function shutdownQueues() {
  for (const local of localQueues.values()) {
    local.clearTimers();
  }
  for (const worker of bullWorkers.values()) {
    await worker.close?.().catch(() => {});
  }
  for (const queue of bullQueues.values()) {
    await queue.close?.().catch(() => {});
  }
  bullWorkers.clear();
  bullQueues.clear();
}

export function resetQueueService() {
  for (const local of localQueues.values()) {
    local.clearTimers();
  }
  localQueues.clear();
  bullDeadLetters.clear();
  activeDriver = "local-fallback";
  bullInitAttempted = false;
}
