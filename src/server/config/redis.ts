import Redis from 'ioredis';

/**
 * Redis Cache & Session Store (03_SYSTEM-DESIGN.md §5)
 * Uses ioredis when REDIS_URL is configured; transparently falls back to an
 * in-memory TTL store when running in local/preview environments without a Redis daemon.
 *
 * Key Namespace Map:
 * - refresh:{userId}:{tokenId} -> Refresh token allow-list (TTL: 7 days)
 * - cart:{userId}              -> Buyer shopping cart JSON (TTL: 7 days)
 * - catalog:list:{queryHash}   -> Cached GET /api/products response (TTL: 60s)
 * - product:{productId}        -> Cached GET /api/products/:id response (TTL: 120s)
 * - rl:{route}:{ipOrUserId}    -> Sliding-window rate-limit counter (TTL: window size)
 */

interface InMemoryEntry {
  value: string;
  expiresAt: number | null;
}

class HybridRedisStore {
  private client: Redis | null = null;
  private memory = new Map<string, InMemoryEntry>();
  private isConnected = false;

  constructor() {
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl) {
      try {
        this.client = new Redis(redisUrl, {
          maxRetriesPerRequest: 2,
          lazyConnect: true,
        });
        this.client.on('connect', () => {
          this.isConnected = true;
        });
        this.client.on('error', () => {
          this.isConnected = false;
        });
        this.client.connect().catch(() => {
          this.isConnected = false;
        });
      } catch {
        this.client = null;
      }
    }
  }

  private cleanExpired(key: string): void {
    const entry = this.memory.get(key);
    if (entry && entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      this.memory.delete(key);
    }
  }

  async get(key: string): Promise<string | null> {
    if (this.client && this.isConnected) {
      return this.client.get(key);
    }
    this.cleanExpired(key);
    return this.memory.get(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (this.client && this.isConnected) {
      if (ttlSeconds && ttlSeconds > 0) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
      return;
    }
    this.memory.set(key, {
      value,
      expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    });
  }

  async del(key: string): Promise<void> {
    if (this.client && this.isConnected) {
      await this.client.del(key);
      return;
    }
    this.memory.delete(key);
  }

  async delByPrefix(prefix: string): Promise<void> {
    if (this.client && this.isConnected) {
      const keys = await this.client.keys(`${prefix}*`);
      if (keys.length > 0) {
        await this.client.del(...keys);
      }
      return;
    }
    for (const k of Array.from(this.memory.keys())) {
      if (k.startsWith(prefix)) {
        this.memory.delete(k);
      }
    }
  }

  async entriesByPrefix(prefix: string): Promise<{ key: string; value: string }[]> {
    if (this.client && this.isConnected) {
      const keys = await this.client.keys(`${prefix}*`);
      const out: { key: string; value: string }[] = [];
      for (const k of keys) {
        const val = await this.client.get(k);
        if (val !== null) {
          out.push({ key: k, value: val });
        }
      }
      return out;
    }
    const out: { key: string; value: string }[] = [];
    for (const k of Array.from(this.memory.keys())) {
      if (k.startsWith(prefix)) {
        this.cleanExpired(k);
        const entry = this.memory.get(k);
        if (entry) {
          out.push({ key: k, value: entry.value });
        }
      }
    }
    return out;
  }

  async incrWithWindow(
    key: string,
    windowSeconds: number
  ): Promise<{ count: number; ttlSeconds: number }> {
    if (this.client && this.isConnected) {
      const count = await this.client.incr(key);
      if (count === 1) {
        await this.client.expire(key, windowSeconds);
      }
      const ttl = await this.client.ttl(key);
      return { count, ttlSeconds: ttl > 0 ? ttl : windowSeconds };
    }
    this.cleanExpired(key);
    const existing = this.memory.get(key);
    if (!existing) {
      const expiresAt = Date.now() + windowSeconds * 1000;
      this.memory.set(key, { value: '1', expiresAt });
      return { count: 1, ttlSeconds: windowSeconds };
    }
    const nextCount = parseInt(existing.value, 10) + 1;
    existing.value = String(nextCount);
    const remainingMs = existing.expiresAt ? existing.expiresAt - Date.now() : windowSeconds * 1000;
    return {
      count: nextCount,
      ttlSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }

  getMode(): 'redis' | 'memory' {
    return this.client && this.isConnected ? 'redis' : 'memory';
  }
}

export const redisStore = new HybridRedisStore();
