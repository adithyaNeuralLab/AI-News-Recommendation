import { logger } from "../utils/logger.js";

export const CACHE_TTLS = {
  feed: 30,
  trending: 120,
  digest: 300,
  translation: 3600,
  search: 60
};

/**
 * Bounded in-memory LRU Cache with TTL expiration and tag-based invalidation.
 */
export class LruCache {
  constructor({ maxEntries = 500, defaultTtlSeconds = 60 } = {}) {
    this.maxEntries = Math.max(10, Number(maxEntries) || 500);
    this.defaultTtlSeconds = Math.max(1, Number(defaultTtlSeconds) || 60);
    this.store = new Map();
    this.tagIndex = new Map(); // tag -> Set<key>
    this.stats = { hits: 0, misses: 0, sets: 0, evictions: 0, invalidations: 0 };
  }

  _removeKeyFromTags(key, tags = []) {
    for (const tag of tags) {
      const bucket = this.tagIndex.get(tag);
      if (bucket) {
        bucket.delete(key);
        if (bucket.size === 0) this.tagIndex.delete(tag);
      }
    }
  }

  get(key, nowMs = Date.now()) {
    const entry = this.store.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return undefined;
    }
    if (entry.expiresAt <= nowMs) {
      this.delete(key);
      this.stats.misses += 1;
      return undefined;
    }
    // Promote to most-recently-used position
    this.store.delete(key);
    this.store.set(key, entry);
    this.stats.hits += 1;
    return entry.value;
  }

  set(key, value, { ttlSeconds = this.defaultTtlSeconds, tags = [], nowMs = Date.now() } = {}) {
    if (this.store.has(key)) {
      const prev = this.store.get(key);
      this._removeKeyFromTags(key, prev.tags);
      this.store.delete(key);
    }

    while (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.store.get(oldestKey);
      this._removeKeyFromTags(oldestKey, oldest?.tags || []);
      this.store.delete(oldestKey);
      this.stats.evictions += 1;
    }

    const cleanTags = Array.from(new Set((tags || []).map(t => String(t).trim()).filter(Boolean)));
    const ttl = Math.max(1, Number(ttlSeconds) || this.defaultTtlSeconds);
    this.store.set(key, {
      value,
      tags: cleanTags,
      expiresAt: nowMs + ttl * 1000
    });

    for (const tag of cleanTags) {
      if (!this.tagIndex.has(tag)) this.tagIndex.set(tag, new Set());
      this.tagIndex.get(tag).add(key);
    }

    this.stats.sets += 1;
    return true;
  }

  delete(key) {
    const entry = this.store.get(key);
    if (!entry) return false;
    this._removeKeyFromTags(key, entry.tags);
    this.store.delete(key);
    return true;
  }

  invalidateTag(tag) {
    const cleanTag = String(tag || "").trim();
    const keys = this.tagIndex.get(cleanTag);
    if (!keys) return 0;
    let count = 0;
    for (const key of Array.from(keys)) {
      if (this.delete(key)) count += 1;
    }
    this.tagIndex.delete(cleanTag);
    this.stats.invalidations += count;
    return count;
  }

  invalidateTags(tags = []) {
    let total = 0;
    for (const tag of tags) {
      total += this.invalidateTag(tag);
    }
    return total;
  }

  clear() {
    this.store.clear();
    this.tagIndex.clear();
  }

  getStats() {
    const total = this.stats.hits + this.stats.misses;
    return {
      ...this.stats,
      size: this.store.size,
      maxEntries: this.maxEntries,
      trackedTags: this.tagIndex.size,
      hitRatePct: total > 0 ? Number(((this.stats.hits / total) * 100).toFixed(1)) : 0
    };
  }
}

const KEY_PREFIX = "ainewshub:cache:";
const TAG_PREFIX = "ainewshub:tag:";

let lruFallback = new LruCache({
  maxEntries: Number.parseInt(process.env.CACHE_MAX_ENTRIES || "500", 10) || 500,
  defaultTtlSeconds: Number.parseInt(process.env.CACHE_DEFAULT_TTL_SECONDS || "60", 10) || 60
});
let redisClient = null;
let redisInitAttempted = false;
let redisStats = { hits: 0, misses: 0, sets: 0, errors: 0, invalidations: 0 };

async function getRedisClient() {
  if (redisClient) return redisClient;
  const redisUrl = (process.env.REDIS_URL || "").trim();
  if (!redisUrl || redisInitAttempted) return null;

  redisInitAttempted = true;
  try {
    const mod = await import("ioredis");
    const RedisCtor = mod.default || mod.Redis || mod;
    const client = new RedisCtor(redisUrl, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      lazyConnect: true
    });
    client.on?.("error", err => {
      redisStats.errors += 1;
      logger.warn("redis_cache_error", { error: err.message });
    });
    await client.connect?.();
    redisClient = client;
    logger.info("redis_cache_connected", { url: redisUrl.replace(/\/\/[^@]+@/, "//***@") });
    return redisClient;
  } catch (err) {
    logger.warn("redis_unavailable_using_lru_fallback", { error: err.message });
    return null;
  }
}

export function setRedisCacheClient(client) {
  redisClient = client || null;
  redisInitAttempted = Boolean(client);
}

export function resetCacheService({ maxEntries = 500, defaultTtlSeconds = 60 } = {}) {
  lruFallback = new LruCache({ maxEntries, defaultTtlSeconds });
  redisClient = null;
  redisInitAttempted = false;
  redisStats = { hits: 0, misses: 0, sets: 0, errors: 0, invalidations: 0 };
}

export async function shutdownCacheService() {
  if (redisClient && typeof redisClient.quit === "function") {
    await redisClient.quit().catch(() => {});
  }
  redisClient = null;
}

export const cacheService = {
  async get(key) {
    const client = await getRedisClient();
    if (client) {
      try {
        const raw = await client.get(`${KEY_PREFIX}${key}`);
        if (raw !== null && raw !== undefined) {
          redisStats.hits += 1;
          return JSON.parse(raw);
        }
        redisStats.misses += 1;
        return undefined;
      } catch {
        redisStats.errors += 1;
      }
    }
    return lruFallback.get(key);
  },

  async set(key, value, { ttlSeconds = 60, tags = [] } = {}) {
    const ttl = Math.max(1, Number(ttlSeconds) || 60);
    const client = await getRedisClient();
    if (client) {
      try {
        const fullKey = `${KEY_PREFIX}${key}`;
        await client.set(fullKey, JSON.stringify(value), "EX", ttl);
        for (const tag of tags || []) {
          const cleanTag = String(tag || "").trim();
          if (!cleanTag) continue;
          const tagKey = `${TAG_PREFIX}${cleanTag}`;
          await client.sadd?.(tagKey, fullKey);
          await client.expire?.(tagKey, Math.max(ttl, 3600));
        }
        redisStats.sets += 1;
        return true;
      } catch {
        redisStats.errors += 1;
      }
    }
    return lruFallback.set(key, value, { ttlSeconds: ttl, tags });
  },

  async del(key) {
    const client = await getRedisClient();
    if (client) {
      try {
        await client.del(`${KEY_PREFIX}${key}`);
      } catch {
        redisStats.errors += 1;
      }
    }
    return lruFallback.delete(key);
  },

  async invalidateTag(tag) {
    const cleanTag = String(tag || "").trim();
    if (!cleanTag) return 0;
    let removed = 0;

    const client = await getRedisClient();
    if (client) {
      try {
        const tagKey = `${TAG_PREFIX}${cleanTag}`;
        const members = (await client.smembers?.(tagKey)) || [];
        if (members.length > 0) {
          await client.del(...members);
          removed += members.length;
        }
        await client.del(tagKey);
        redisStats.invalidations += removed;
      } catch {
        redisStats.errors += 1;
      }
    }

    removed += lruFallback.invalidateTag(cleanTag);
    return removed;
  },

  async invalidateTags(tags = []) {
    let total = 0;
    for (const tag of tags || []) {
      total += await this.invalidateTag(tag);
    }
    return total;
  },

  async wrap(key, computeFn, { ttlSeconds = 60, tags = [] } = {}) {
    const cached = await this.get(key);
    if (cached !== undefined) {
      return { value: cached, hit: true };
    }
    const fresh = await computeFn();
    if (fresh !== undefined && fresh !== null) {
      await this.set(key, fresh, { ttlSeconds, tags });
    }
    return { value: fresh, hit: false };
  },

  async clear() {
    lruFallback.clear();
  },

  getStats() {
    const mode = redisClient ? "redis" : "memory-lru";
    return {
      driver: mode,
      redisConfigured: Boolean((process.env.REDIS_URL || "").trim()),
      lru: lruFallback.getStats(),
      redis: { ...redisStats }
    };
  }
};
