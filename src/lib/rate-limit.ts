import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { rateLimits } from "@/lib/db/schema";

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  limit: number;
  resetAt: Date;
};

type RedisPipelineResult = { result?: unknown; error?: string };
type MemoryBucket = { count: number; resetAt: number };

const redisResult = { lastErrorLogAt: 0 };

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ""), token };
}

async function redisPipeline(
  config: { url: string; token: string },
  commands: (string | number)[][],
): Promise<RedisPipelineResult[]> {
  const response = await fetch(`${config.url}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(2500),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Redis pipeline failed with ${response.status}`);
  return (await response.json()) as RedisPipelineResult[];
}

function logRedisFallback(error: unknown) {
  const now = Date.now();
  if (now - redisResult.lastErrorLogAt < 60_000) return;
  redisResult.lastErrorLogAt = now;
  console.error("[rate-limit] redis unavailable, using fallback", error);
}

async function redisRateLimit(
  redis: { url: string; token: string },
  bucket: string,
  limit: number,
  windowSeconds: number,
  resetAt: Date,
): Promise<RateLimitResult> {
  const windowStartMs = resetAt.getTime() - windowSeconds * 1000;
  const key = `ultima:rl:${bucket}:${windowStartMs}`;
  const results = await redisPipeline(redis, [
    ["INCR", key],
    ["EXPIRE", key, windowSeconds + 5],
  ]);
  if (results[0]?.error) throw new Error(results[0].error);
  const count = Number(results[0]?.result ?? limit + 1);
  return { allowed: count <= limit, count, limit, resetAt };
}

function memoryRateLimit(bucket: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  let entry = memoryBuckets.get(bucket);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    memoryBuckets.set(bucket, entry);
  }
  entry.count += 1;

  if (memoryBuckets.size > MEMORY_BUCKET_LIMIT) {
    for (const [key, candidate] of memoryBuckets) {
      if (candidate.resetAt <= now) memoryBuckets.delete(key);
      if (memoryBuckets.size <= MEMORY_BUCKET_LIMIT / 2) break;
    }
    while (memoryBuckets.size > MEMORY_BUCKET_LIMIT) {
      const oldest = memoryBuckets.keys().next().value;
      if (oldest === undefined) break;
      memoryBuckets.delete(oldest);
    }
  }

  return {
    allowed: entry.count <= limit,
    count: entry.count,
    limit,
    resetAt: new Date(entry.resetAt),
  };
}

const memoryBuckets = new Map<string, MemoryBucket>();
const MEMORY_BUCKET_LIMIT = 20_000;

const onceCache = new Map<string, number>();
const ONCE_CACHE_LIMIT = 50_000;

function memoryConsumeOnce(token: string, ttlSeconds: number): boolean {
  const now = Date.now();
  const expiresAt = onceCache.get(token);
  if (expiresAt && expiresAt > now) return false;
  if (onceCache.size >= ONCE_CACHE_LIMIT) {
    for (const [key, expiry] of onceCache) {
      if (expiry <= now) onceCache.delete(key);
      if (onceCache.size <= ONCE_CACHE_LIMIT / 2) break;
    }
    while (onceCache.size >= ONCE_CACHE_LIMIT) {
      const oldest = onceCache.keys().next().value;
      if (oldest === undefined) break;
      onceCache.delete(oldest);
    }
  }
  onceCache.set(token, now + Math.max(ttlSeconds, 60) * 1000);
  return true;
}

async function dbRateLimit(
  bucket: string,
  limit: number,
  windowStart: Date,
  resetAt: Date,
): Promise<RateLimitResult> {
  const [row] = await db
    .insert(rateLimits)
    .values({ bucket, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.bucket, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  const count = row?.count ?? limit + 1;
  return { allowed: count <= limit, count, limit, resetAt };
}

/**
 * Fast limiter for public API hot paths. Uses Redis when configured, otherwise
 * per-instance memory, so attack traffic never turns into Postgres writes.
 */
export async function fastRateLimit(
  bucket: string,
  limit: number,
  windowSeconds = 60,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const resetAt = new Date(windowStart + windowMs);

  const redis = redisConfig();
  if (redis) {
    try {
      return await redisRateLimit(redis, bucket, limit, windowSeconds, resetAt);
    } catch (error) {
      logRedisFallback(error);
    }
  }

  return memoryRateLimit(bucket, limit, windowSeconds);
}

/**
 * Durable limiter for security-sensitive admin/2FA actions. Uses Redis when
 * configured, otherwise Postgres for cross-instance enforcement. Do not use
 * this on flood-prone public endpoints.
 */
export async function rateLimit(
  bucket: string,
  limit: number,
  windowSeconds = 60,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const resetAt = new Date(windowStart + windowMs);

  const redis = redisConfig();
  if (redis) {
    try {
      return await redisRateLimit(redis, bucket, limit, windowSeconds, resetAt);
    } catch (error) {
      logRedisFallback(error);
    }
  }

  return dbRateLimit(bucket, limit, new Date(windowStart), resetAt);
}

/**
 * One-time token/nonce consumer. Redis provides distributed replay protection
 * when configured; otherwise a bounded in-memory cache is used so signed API
 * requests do not write to Postgres on every validation.
 */
export async function consumeOnce(token: string, _windowStart: Date, ttlSeconds = 3600): Promise<boolean> {
  const redis = redisConfig();
  if (redis) {
    try {
      const results = await redisPipeline(redis, [
        ["SET", `ultima:once:${token}`, "1", "EX", ttlSeconds, "NX"],
      ]);
      if (results[0]?.error) throw new Error(results[0].error);
      return results[0]?.result === "OK";
    } catch (error) {
      logRedisFallback(error);
    }
  }

  return memoryConsumeOnce(token, ttlSeconds);
}
