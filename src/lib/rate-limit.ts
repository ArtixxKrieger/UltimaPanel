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
 * Fixed-window limiter. Uses Upstash Redis when configured, otherwise the
 * shared Postgres table. Cleanup is handled by the housekeeping cron rather
 * than probabilistic deletes on the request path.
 */
export async function rateLimit(
  bucket: string,
  limit: number,
  windowSeconds = 60,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now / windowMs) * windowMs);
  const resetAt = new Date(windowStart.getTime() + windowMs);

  const redis = redisConfig();
  if (redis) {
    try {
      const key = `ultima:rl:${bucket}:${windowStart.getTime()}`;
      const results = await redisPipeline(redis, [
        ["INCR", key],
        ["EXPIRE", key, windowSeconds + 5],
      ]);
      const count = Number(results[0]?.result ?? limit + 1);
      return { allowed: count <= limit, count, limit, resetAt };
    } catch (error) {
      console.error("[rate-limit] redis unavailable, falling back to Postgres", error);
    }
  }

  return dbRateLimit(bucket, limit, windowStart, resetAt);
}

/**
 * Atomically consume a one-time token. Returns true only for the first caller.
 * With Redis this is a single SET NX EX; without it, the primary key in
 * rate_limits enforces uniqueness until the housekeeping job removes it.
 */
export async function consumeOnce(token: string, windowStart: Date, ttlSeconds = 3600): Promise<boolean> {
  const redis = redisConfig();
  if (redis) {
    try {
      const results = await redisPipeline(redis, [
        ["SET", `ultima:once:${token}`, "1", "EX", ttlSeconds, "NX"],
      ]);
      return results[0]?.result === "OK";
    } catch (error) {
      console.error("[rate-limit] redis unavailable, falling back to Postgres for one-time token", error);
    }
  }

  const [row] = await db
    .insert(rateLimits)
    .values({ bucket: `once:${token}`, windowStart, count: 1 })
    .onConflictDoNothing()
    .returning({ bucket: rateLimits.bucket });
  return Boolean(row);
}
